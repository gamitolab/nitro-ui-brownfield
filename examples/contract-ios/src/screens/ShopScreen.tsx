import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Text, View } from 'nitro-ui-renderer'
import { consume, useContract, useValue } from 'nitro-ui-brownfield-contract'
import { Coupons } from '../contracts/generated/coupons.contract.generated'
import { Loyalty } from '../contracts/generated/loyalty.contract.generated'
import { Shop, type Order } from '../contracts/generated/shop.contract.generated'
import { Versioned } from '../contracts/generated/versioned.contract.generated'
import { Button } from '../components/Button'
import { Fallback } from '../components/Fallback'
import { Line } from '../components/Line'
import { describeError, reasonOf, report } from '../journal'

export interface ShopScreenProps {
  /** Run the React-side checks once when the screen mounts (the host's scenarios pass `true`). */
  run: boolean
}

/**
 * React consumes what the host provides. Each check ends in one line `<scenario> PASS|FAIL|SKIP <detail>`, shown
 * here and written to the host's journal.
 */
export function ShopScreen(props: ShopScreenProps): ReactElement {
  return (
    <Fallback name="ShopScreen">
      <ShopContent run={props.run} />
    </Fallback>
  )
}

const ORDER: Order = { id: 'A-42', total: 40, items: ['latte', 'croissant'] }

function ShopContent({ run }: ShopScreenProps): ReactElement {
  const shop = useContract(Shop)
  const loyalty = useContract(Loyalty)
  const session = useValue(shop.session)
  const points = useValue(loyalty.points)
  const [lines, setLines] = useState<string[]>([])
  const started = useRef(false)

  const add = (line: string) => {
    report(line)
    setLines((previous) => [...previous, line])
  }

  // Provider change on the host side (scenario host-swap): the same reference follows the new provider.
  useEffect(() => {
    if (session === undefined) return
    let title: string
    try {
      title = shop.translate('cart.title')
    } catch (error) {
      title = describeError(error)
    }
    report(`host-swap STEP session=${session.userId} translate=${title}`)
  }, [session, shop])

  const runAll = async () => {
    for (const check of CHECKS) add(await check())
  }

  useEffect(() => {
    if (!run || started.current) return
    started.current = true
    void runAll()
  })

  return (
    <View layout={{ flex: 1, padding: 16 }} style={{ background: '#f0fdf4' }}>
      <Text fontSize={20} fontWeight="bold">Shop screen</Text>
      <Line text={`session: ${session === undefined ? 'nobody provides' : `${session.userId} signedIn=${session.signedIn}`}`} />
      <Line text={`loyalty points: ${points ?? 'nobody provides'}`} />
      <Button title="Run the React checks" onPress={() => void runAll()} />
      {lines.map((line, index) => (
        <Line key={index} text={line} />
      ))}
    </View>
  )
}

type Check = () => Promise<string>

/** Runs `body`; a thrown error becomes a FAIL line of `scenario`. */
const guarded = (scenario: string, body: () => Promise<string>): Check => async () => {
  try {
    return await body()
  } catch (error) {
    return `${scenario} FAIL unexpected ${describeError(error)}`
  }
}

/** Every member kind, React to host: sync with a result, struct in and out, Promise, Promise with structs, void. */
const reactCalls = guarded('react-calls', async () => {
  const shop = consume(Shop)
  const failures: string[] = []
  const expect = (what: string, actual: unknown, expected: unknown) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) failures.push(`${what}=${JSON.stringify(actual)} expected ${JSON.stringify(expected)}`)
  }
  expect('translate', shop.translate('cart.title'), 'Cart')
  expect('quote', shop.quote(ORDER), { subtotal: 40, tax: 10, total: 50 })
  expect('getAccessToken', await shop.getAccessToken(), 'token-1')
  expect('checkout', await shop.checkout(ORDER), { status: 'paid', reference: 'R-A-42' })
  expect('trackEvent', shop.trackEvent({ name: 'shop-opened', value: 1 }), undefined)
  expect('session.signedIn', typeof shop.session.get().signedIn, 'boolean')
  return failures.length === 0
    ? 'react-calls PASS translate, quote, getAccessToken, checkout, trackEvent, session'
    : `react-calls FAIL ${failures.join('; ')}`
})

/** A host implementation that throws or rejects reaches React as `provider-failed`. */
const reactProviderFailed = guarded('react-provider-failed', async () => {
  const shop = consume(Shop)
  const results: string[] = []
  let ok = true
  try {
    const value = shop.failNow('boom')
    // Swift's generated protocol has no `throws` on sync members, so the Swift host cannot fail one; it answers this.
    if (value === 'cannot-throw') results.push('failNow SKIP (a Swift sync member cannot throw)')
    else {
      ok = false
      results.push(`failNow returned ${value}`)
    }
  } catch (error) {
    const pass = reasonOf(error) === 'provider-failed' && describeError(error).includes('boom')
    ok &&= pass
    results.push(`failNow ${pass ? 'provider-failed' : describeError(error)}`)
  }
  try {
    const value = await shop.failLater('boom')
    ok = false
    results.push(`failLater resolved ${value}`)
  } catch (error) {
    const pass = reasonOf(error) === 'provider-failed' && describeError(error).includes('boom')
    ok &&= pass
    results.push(`failLater ${pass ? 'provider-failed' : describeError(error)}`)
  }
  return `react-provider-failed ${ok ? 'PASS' : 'FAIL'} ${results.join('; ')}`
})

/** Nobody provides `Coupons`: a sync call throws `no-provider`, a Promise call rejects with it and never throws. */
const reactNobody = guarded('react-nobody', async () => {
  const coupons = consume(Coupons)
  const results: string[] = []
  let ok = true
  try {
    coupons.apply('WELCOME')
    ok = false
    results.push('apply answered')
  } catch (error) {
    ok &&= reasonOf(error) === 'no-provider'
    results.push(`apply ${reasonOf(error)}`)
  }
  let promise: Promise<boolean> | undefined
  try {
    promise = coupons.applyLater('WELCOME')
  } catch (error) {
    ok = false
    results.push(`applyLater threw synchronously: ${reasonOf(error)}`)
  }
  if (promise !== undefined) {
    try {
      await promise
      ok = false
      results.push('applyLater resolved')
    } catch (error) {
      ok &&= reasonOf(error) === 'no-provider'
      results.push(`applyLater rejected ${reasonOf(error)}`)
    }
  }
  // What the app decides on its own: fall back to a code typed by the person.
  return `react-nobody ${ok ? 'PASS' : 'FAIL'} ${results.join('; ')}; the app falls back to manual entry`
})

/**
 * Contract mismatch. With the normal build the bundle and the binary agree, so `ping` answers and the line says
 * SKIP. After `bun run contracts:variant` and a reload from the dev server (README, "Running the scenarios"), the bundle carries the
 * changed contract and the call fails with `contract-mismatch` and both hashes.
 */
const mismatch = guarded('mismatch', async () => {
  try {
    const answer = consume(Versioned).ping()
    return `mismatch SKIP not staged: the bundle and the binary agree (ping=${answer}, bundleHash=${Versioned.hash})`
  } catch (error) {
    if (reasonOf(error) === 'contract-mismatch') return `mismatch PASS ${describeError(error)}`
    return `mismatch FAIL ${describeError(error)}`
  }
})

/** React reads the module-level `Loyalty` provider React itself registered, through native. */
const reactLoyalty = guarded('react-loyalty', async () => {
  const loyalty = consume(Loyalty)
  const before = loyalty.points.get()
  const after = await loyalty.redeem('COFFEE')
  const now = loyalty.points.get()
  return after === before + 10 && now === after
    ? `react-loyalty PASS points ${before} -> ${after}`
    : `react-loyalty FAIL points before=${before} redeem=${after} now=${now}`
})

const CHECKS: Check[] = [reactCalls, reactProviderFailed, reactNobody, mismatch, reactLoyalty]
