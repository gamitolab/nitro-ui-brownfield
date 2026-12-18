import { useRef, useState, type ReactElement } from 'react'
import { Text, View } from 'nitro-ui-renderer'
import { useContract, useProvide, useValue } from 'nitro-ui-brownfield-contract'
import { Gauge } from '../contracts/generated/gauge.contract.generated'
import { Orders } from '../contracts/generated/orders.contract.generated'
import { Ticker } from '../contracts/generated/ticker.contract.generated'
import { Button } from '../components/Button'
import { Fallback } from '../components/Fallback'
import { Line } from '../components/Line'
import { report } from '../journal'

export interface OrdersScreenProps {
  /** Tells instances apart: the host expects `whoAnswers()` to return `screen:<label>`. */
  label: string
}

/**
 * Provides `Orders` and `Gauge` while it is mounted, and shows the host's `Ticker` value with a render counter, so
 * the gate is visible: while this screen is covered the counter does not move.
 */
export function OrdersScreen(props: OrdersScreenProps): ReactElement {
  return (
    <Fallback name={`OrdersScreen ${props.label}`}>
      <OrdersContent label={props.label} />
    </Fallback>
  )
}

function OrdersContent({ label }: OrdersScreenProps): ReactElement {
  const renders = useRef(0)
  renders.current += 1
  const mark = useRef(0)
  const ticker = useContract(Ticker)
  const count = useValue(ticker.count)
  const [cartCount, setCartCount] = useState(0)
  const [shown, setShown] = useState('none')
  const [notes, setNotes] = useState<string[]>([])

  useProvide(Orders, {
    whoAnswers: () => `screen:${label}`,
    showOrder(id) {
      // Two state changes inside a synchronous call from the host: both are committed, and `cartCount` reaches
      // the host, before the call returns.
      setShown(id)
      setCartCount((n) => n + 1)
      return true
    },
    summarize: async (order) => ({ id: order.id, lines: order.items.length, label }),
    note(text) {
      setNotes((previous) => [...previous.slice(-2), text])
      report(`note STEP screen:${label} received "${text}"`)
      // Scenario `restart-in-frame`: a line written from the next animation frame, an entry into JavaScript that
      // no host call made (the frame callback of the platform's display timer).
      if (text.startsWith('frame:')) requestAnimationFrame(() => report(`frame STEP screen:${label} ${text.slice('frame:'.length)}`))
      // Scenario `host-void`: a failing void call reaches the host as a typed error.
      if (text.startsWith('fail:')) throw new Error(`screen:${label} note failed on purpose (${text})`)
    },
    cartCount,
    failNow(reason) {
      throw new Error(`screen:${label} failed on purpose (${reason})`)
    },
    failLater: async (reason) => {
      throw new Error(`screen:${label} rejected on purpose (${reason})`)
    },
  })

  useProvide(Gauge, {
    mark() {
      mark.current = renders.current
    },
    report: () => ({ renders: renders.current - mark.current, lastSeen: count ?? -1 }),
  })

  return (
    <View layout={{ flex: 1, padding: 16 }} style={{ background: '#eff6ff' }}>
      <Text fontSize={20} fontWeight="bold">{`Orders screen ${label}`}</Text>
      <Line text={`answers as: screen:${label}`} />
      <Line text={`ticker: ${count ?? 'nobody provides'}`} />
      <Line text={`renders: ${renders.current} (since mark: ${renders.current - mark.current})`} />
      <Line text={`cart count: ${cartCount}`} />
      <Line text={`last order shown: ${shown}`} />
      <Line text={`notes: ${notes.join(' | ') || 'none'}`} />
      <Button title={`Add to cart (${label})`} onPress={() => setCartCount((n) => n + 1)} />
      {/* Scenario `restart-on-tap`: a real tap whose press handler calls the host's `Journal.write`. */}
      <Button title="Restart from a tap" onPress={() => report(`tap STEP screen:${label} restart-on-tap`)} />
    </View>
  )
}
