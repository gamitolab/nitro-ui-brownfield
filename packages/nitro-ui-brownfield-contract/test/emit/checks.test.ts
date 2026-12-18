import { describe, expect, test } from 'bun:test'
import { hashContract } from '../../src/generator/canonical'
import { NITRO_MODULE, SWIFT } from '../../src/generator/emit/names'
import { emitSet, readSet, SETS, type SetName } from './helpers'

/**
 * The leak pattern for app-facing files, with the names of nitro-core (Swift module `NitroModules`,
 * Kotlin package `com.margelo.nitro.core`, Nitro UI modules `NitroUI…`) and the nitro-core types an adapter
 * handles (`ArrayBuffer`, `Callback`, nitrogen's `Variant_…`).
 */
const LEAK = /margelo|NitroModules|NitroUI|Nitro[A-Z][a-zA-Z]*Core|HybridObject|AnyMap|Promise<|ArrayBuffer|Callback|Variant_|com\.margelo/

test('the leak pattern catches the Nitro core module and any NitroUI name, not the facade module', () => {
  expect(LEAK.test(NITRO_MODULE.appleModule)).toBe(true)
  expect(LEAK.test('NitroUIRuntime')).toBe(true)
  expect(LEAK.test(`import ${SWIFT.facadeModule}`)).toBe(false)
})

const sets = Object.keys(SETS) as SetName[]

describe('the app-facing Swift and Kotlin files name no Nitro or C++ type', () => {
  for (const set of sets) {
    for (const f of emitSet(set).filter((f) => f.role === 'swift-facade' || f.role === 'kotlin-facade')) {
      test(`${set}: ${f.path.split('/').slice(-1)[0]}`, () => {
        const hits = f.contents.split('\n').filter((line) => LEAK.test(line))
        expect(hits).toEqual([])
      })
    }
  }
  test('the adapters do use them (the pattern is not blind)', () => {
    const core = emitSet('samples').filter((f) => f.role === 'swift-core' || f.role === 'kotlin-core')
    expect(core.every((f) => LEAK.test(f.contents))).toBe(true)
  })
})

describe('no app-facing file and no TypeScript half says surface or container', () => {
  for (const set of sets) {
    for (const f of emitSet(set).filter((f) => f.role === 'swift-facade' || f.role === 'kotlin-facade' || f.role === 'js')) {
      test(`${set}: ${f.path.split('/').slice(-1)[0]}`, () => {
        expect(f.contents).not.toMatch(/surface|container/i)
      })
    }
  }
})

describe('the TS half, the Swift half and the Kotlin half carry the hash of hashContract', () => {
  for (const set of sets) {
    const files = emitSet(set)
    for (const contract of readSet(set).contracts) {
      test(`${set}: ${contract.name}`, () => {
        const hash = hashContract(contract)
        expect(hash).toMatch(/^[0-9a-f]{64}$/)
        const js = files.filter((f) => f.role === 'js').map((f) => f.contents.match(new RegExp(`export const ${contract.name}: [\\s\\S]*?> = \\{\\n  name: '${contract.name}',\\n  hash: '([0-9a-f]+)'`))?.[1]).find(Boolean)
        const swift = files.find((f) => f.role === 'swift-facade' && f.path.endsWith(`/${contract.name}.swift`))!.contents.match(/public static let hash = "([0-9a-f]+)"/)?.[1]
        const kotlin = files.find((f) => f.role === 'kotlin-facade' && f.path.endsWith(`/${contract.name}.kt`))!.contents.match(/override val hash: String = "([0-9a-f]+)"/)?.[1]
        expect([js, swift, kotlin]).toEqual([hash, hash, hash])
      })
    }
  }
})

test('the manifest lists every other file with its hash, and every contract with its hash', () => {
  const files = emitSet('samples')
  const manifest = JSON.parse(files.find((f) => f.role === 'manifest')!.contents)
  expect(manifest.files.length).toBe(files.length - 1)
  expect(manifest.contracts.map((c: { name: string }) => c.name)).toEqual(['BackHandler', 'Loyalty', 'Orders', 'Shop'])
  for (const c of readSet('samples').contracts) {
    expect(manifest.contracts.find((x: { name: string }) => x.name === c.name).hash).toBe(hashContract(c))
  }
})

test('a Swift value listener forwards an update to undefined when the conversion can throw', () => {
  const adapter = emitSet('wide').find((f) => f.role === 'swift-core' && f.path.endsWith('/HybridWide.swift'))!.contents
  const start = adapter.indexOf('func addOnAttachmentChangedListener')
  const listener = adapter.slice(start, adapter.indexOf('\n  }\n', start))
  // `try?` on an optional result flattens nil into "conversion failed", so the update would be dropped.
  expect(listener).not.toContain('try?')
  expect(listener).toContain('listener.callAndForget(wire)')
})

describe('a JS consumer value listener is registered as a JS listener', () => {
  // The core drops JS listeners from its relays when the runtime will be destroyed; a listener registered through
  // the public `addListener` would stay and call a callback of a dead runtime.
  const core = (role: string, suffix: string) => emitSet('samples').find((f) => f.role === role && f.path.endsWith(suffix))!.contents

  test('Swift: addOn<X>ChangedListener calls addJSListener, never the public addListener', () => {
    const adapter = core('swift-core', '/HybridShop.swift')
    expect(adapter).toContain('consumer.session.addJSListener { value in')
    expect(adapter).not.toContain('.addListener {')
  })

  test('Kotlin: addOn<X>ChangedListener calls addJavaScriptListener, never the public addListener', () => {
    const adapter = core('kotlin-core', '/HybridShop.kt')
    expect(adapter).toContain('consumer.session.addJavaScriptListener { value ->')
    expect(adapter).not.toContain('.addListener {')
  })
})

describe('the generated token says whether the binary knows its contract', () => {
  const token = emitSet('samples').find((f) => f.role === 'js' && f.path.endsWith('/shop.contract.generated.ts'))!.contents

  test('known() checks both statics of the registry, and a registry that cannot be loaded counts as unknown', () => {
    expect(token).toContain(
      "  known: () => {\n    try {\n      return typeof $registry.consumeShop === 'function' && typeof $registry.provideShop === 'function'\n    } catch {\n      return false\n    }\n  },\n",
    )
  })
})

describe('the wire shape leaves contract hashes alone and shows in the manifest', () => {
  // Captured with the emitters before the argument structs existed.
  const before: Record<string, string> = {
    Shop: 'bb7457c5da80e4deba18e7e65f5dd11b7d54aa953e505a06ccac52927fb8147a',
    Orders: '6d3c4f692523df5b368793fdeb6858ad3a514401be2528cebbec4f89b06cc66d',
    Loyalty: 'dfae46a49962faf0c0cedf2c83ac659a570d53a5221d4eb43840d68dd7838741',
    BackHandler: '23a5bdf9ae9735b83839e5510fef6f05afcfcac11a5e24ae340fb81b458a1fa2',
    Wide: 'd3f0f5f6a523421be4e43ef527d0ab3feaefbd922eb0f2a22077f4fc2249189a',
    Extra: '577bdc181afe7f80dc4fd8fbf8ffe0574fcaca7e653fb0168c220e25ebfc604f',
    Lengthy: '7565842df3d36091631ffef36e26708225ce5834b951e19763c40cd07564dcfc',
  }

  test('every unchanged contract keeps the hash it had before the generated structs', () => {
    for (const set of ['samples', 'wide', 'long'] as const) {
      for (const c of readSet(set).contracts) expect({ contract: c.name, hash: hashContract(c) }).toEqual({ contract: c.name, hash: before[c.name]! })
    }
  })

  test('the manifest shows emitter version 7 (a void member provided from JavaScript is called synchronously)', () => {
    const manifest = emitSet('long').find((f) => f.role === 'manifest')!
    expect(JSON.parse(manifest.contents).version).toEqual({ canonicalForm: 1, emitter: 7 })
  })
})

test('every throwing Swift adapter entry checks the thread before MainActor.assumeIsolated', () => {
  const unchecked: string[] = []
  for (const set of Object.keys(SETS) as SetName[]) {
    for (const f of emitSet(set).filter((f) => f.role === 'swift-core')) {
      let entry: { name: string; checked: boolean } | undefined
      for (const line of f.contents.split('\n')) {
        const head = line.match(/^\s*(?:static )?func (\w+)\(.*\bthrows\b/)
        if (head !== null) entry = { name: head[1]!, checked: false }
        if (line.includes('ContractCore.requireMain(') && entry !== undefined) entry.checked = true
        // The subscription remover is a non-throwing callback: it cannot report wrongThread.
        if (line.includes('MainActor.assumeIsolated') && !line.includes('.native {') && entry?.checked !== true) {
          unchecked.push(`${set}/${f.path.split('/').at(-1)}: ${entry?.name ?? '?'}`)
        }
      }
    }
  }
  expect(unchecked).toEqual([])
})

describe('a host void call to a React provider runs at once and its failure is typed', () => {
  const adapter = (role: string, name: string) => emitSet('samples').find((f) => f.role === role && f.path.endsWith(name))!.contents
  const member = (text: string, start: string) => text.slice(text.indexOf(start), text.indexOf('},', text.indexOf(start)))

  test('Swift: the stored trackEvent calls JavaScript with callSync and wraps a failure as provider-failed', () => {
    const body = member(adapter('swift-core', '/HybridShop.swift'), 'trackEvent: { event in')
    expect(body).toContain('do { try provider.trackEvent.callSync(toWireAnalyticsEvent(event)) } catch { throw ContractCore.providerFailed(NitroBrownfieldContract.Shop.self, member: "trackEvent", error) }')
    expect(body).not.toContain('callAndForget')
  })

  test('Kotlin: the stored trackEvent calls JavaScript with callSync and wraps a failure as provider-failed', () => {
    const body = member(adapter('kotlin-core', '/HybridShop.kt'), 'trackEvent = { event ->')
    expect(body).toContain('try { provider.trackEvent.callSync(toWireAnalyticsEvent(event)) } catch (error: Throwable) { throw ContractCore.providerFailed(nitroui.brownfield.contract.Shop, "trackEvent", error) }')
    expect(body).not.toContain('callAndForget')
  })

  test('a value subscription is still removed without waiting (callAndForget), as before', () => {
    expect(adapter('swift-core', '/HybridShop.swift')).toContain('return { subscription.remove.callAndForget() }')
    expect(adapter('kotlin-core', '/HybridShop.kt')).toContain('val remove: () -> Unit = { subscription.remove.callAndForget() }')
  })
})

describe('every generated Swift enum is frozen', () => {
  // In a binary built with library evolution, a non-frozen public enum can gain cases, so a Swift 6 app could not
  // switch over it exhaustively. A contract change makes a new binary anyway, so the generated enums are frozen.
  for (const set of sets) {
    for (const f of emitSet(set).filter((f) => f.role === 'swift-facade')) {
      test(`${set}: ${f.path.split('/').slice(-1)[0]}`, () => {
        const lines = f.contents.split('\n')
        // The contract's own token is a caseless enum used as a name (`Shop.self`): nothing switches over it.
        const token = `: ${SWIFT.contractProtocol} {`
        const unfrozen = lines.filter((line) => /^\s*public enum /.test(line) && !line.trimEnd().endsWith(token))
        expect(unfrozen).toEqual([])
      })
    }
  }
})
