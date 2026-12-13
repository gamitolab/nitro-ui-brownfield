/**
 * The production binding: the package entry binds the runtime to the base's REAL JavaScript module
 * (`nitro-ui-brownfield` and its `/internal` subpath), and each of the four ports reaches it.
 *
 * Only the native layer under the base is stubbed, because it cannot load in a unit test: Nitro's native proxy
 * (`globalThis.NitroModulesProxy`, which the real `nitro-core` reads; its `getHybridClass` returns a fake of the base's
 * generated `SurfaceRegistry` hybrid class that keeps the handlers and observers the base installs),
 * `nitro-ui-runtime` (globals) and `nitro-ui-renderer` (`renderRoot`, here this package's test reconciler with a
 * `flushSync` like the root handle of the patched renderer). The base's handlers, activity mirror and lifecycle are its own code.
 *
 * The generated half is the runtime tests' `FakeNative`. The base keeps one module instance for the whole file, so
 * each test uses its own surface ids, and the will-destroy test runs last.
 */
import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { createElement as h, useState, type ReactElement } from 'react'
import { FakeNative, HostValue } from '../runtime/support/fakes'
import { createTestRoot, flushSync, settle, type TestRoot } from '../runtime/support/renderer'
import { hostShop, ORDERS, SHOP, type OrdersShape, type Session, type ShopShape } from '../runtime/support/setup'

type Lib = typeof import('../../src/main')
type Base = typeof import('nitro-ui-brownfield')
type Internal = typeof import('nitro-ui-brownfield/internal')

const BASE_DIR = dirname(Bun.resolveSync('nitro-ui-brownfield/package.json', import.meta.dir))
const fromBase = (specifier: string) => Bun.resolveSync(specifier, BASE_DIR)

/** What the base installed into its native registry when it was evaluated. */
const installed: {
  mount?: (request: { surfaceId: string; name: string; propsJson: string }, controller: unknown) => void
  unmount?: (surfaceId: string) => void
  activityChanged?: (surfaceId: string, isActive: boolean) => void
  runtimeWillDestroy?: () => void
} = {}
const roots = new Map<string, TestRoot>()

const FakeSurfaceRegistry = {
  installHandlers(mount: never, _update: unknown, unmount: never) {
    installed.mount = mount
    installed.unmount = unmount
  },
  installObservers(activityChanged: never, runtimeWillDestroy: never) {
    installed.activityChanged = activityChanged
    installed.runtimeWillDestroy = runtimeWillDestroy
  },
  reportReady() {},
  reportFailed(report: unknown) {
    throw new Error(`unexpected surface failure: ${JSON.stringify(report)}`)
  },
}

/** `renderRoot` of the renderer, over the test reconciler: commits synchronously, with the patched renderer's `flushSync`. */
function renderRoot(element: ReactElement, controller: { surfaceId: string }) {
  const root = createTestRoot()
  roots.set(controller.surfaceId, root)
  root.render(element)
  return { render: (next: ReactElement) => root.render(next), unmount: () => root.unmount(), flushSync }
}

let lib: Lib
let base: Base
let internal: Internal

const PROXY = 'NitroModulesProxy'
const savedProxy = Object.getOwnPropertyDescriptor(globalThis, PROXY)

beforeAll(async () => {
  const { version } = createRequire(fromBase('nitro-core')).call(null, '../commonjs/version.js') as { version: string }
  Object.assign(globalThis, { [PROXY]: { version, getHybridClass: () => FakeSurfaceRegistry } })
  mock.module(fromBase('nitro-ui-runtime'), () => ({}))
  mock.module(fromBase('nitro-ui-renderer'), () => ({ renderRoot }))
  lib = await import('../../src/main')
  base = await import('nitro-ui-brownfield')
  internal = await import('nitro-ui-brownfield/internal')
})

afterAll(() => {
  if (savedProxy === undefined) delete (globalThis as Record<string, unknown>)[PROXY]
  else Object.defineProperty(globalThis, PROXY, savedProxy)
})

let nextId = 0
/** Registers `component` under a new surface name and lets "native" open it; returns the surface id and its root. */
function open(component: () => ReactElement | null): { id: string; root: TestRoot } {
  nextId += 1
  const id = `0f6c2a4e-1b3d-4e5f-8a9b-00000000000${nextId}`
  const name = `BindingScreen${nextId}`
  base.registerSurface(name, component)
  installed.mount!({ surfaceId: id, name, propsJson: '{}' }, { surfaceId: id })
  return { id, root: roots.get(id)! }
}

/** One generated half for the whole file: the runtime keeps its consumers per contract name, as in one bundle. */
const native = new FakeNative()
const shopToken = native.token<ShopShape>({ ...SHOP, members: { ...SHOP.members } })
const ordersToken = native.token<OrdersShape>({ ...ORDERS, members: { ...ORDERS.members } })
function tokens() {
  return { native, shop: shopToken, orders: ordersToken }
}

describe('the package entry binds the runtime to the base', () => {
  test('the base installed its handlers and observers, and a call through the entry reaches native (not "not bound")', () => {
    expect(installed.mount).toBeDefined()
    expect(installed.activityChanged).toBeDefined()
    expect(installed.runtimeWillDestroy).toBeDefined()
    const { native, shop } = tokens()
    native.provideHost('Shop', hostShop())
    expect(lib.consume(shop).translate('k')).toBe('t:k')
  })

  test('identity: a React provider registers under the id of the surface the base mounted it in', () => {
    const { native, orders } = tokens()
    const { id } = open(() => {
      lib.useProvide(orders, { showOrder: () => true, loadOrder: async () => 'x', logOrder: () => {}, status: 'idle' })
      return null
    })
    expect(native.lines.filter((line) => line.contract === 'Orders').map((line) => line.scope)).toContain(id)
  })

  test('flush: a host call to a React provider commits its state update before it returns, through the base', () => {
    const { native, orders } = tokens()
    const { root } = open(() => {
      const [shown, setShown] = useState('none')
      lib.useProvide(orders, {
        showOrder: (orderId) => {
          setShown(orderId)
          return true
        },
        loadOrder: async () => 'x',
        logOrder: () => {},
        status: 'idle',
      })
      return h('text', null, shown)
    })
    const before = internal.flushUnavailableCount()
    expect(native.callReact('Orders', 'showOrder', 'A-17')).toBe(true)
    expect(root.text()).toBe('A-17')
    expect(internal.flushUnavailableCount()).toBe(before)
  })

  test('activity: a value consumer on a surface the base reports covered is gated, and gets the latest value once when active', async () => {
    const { native, shop } = tokens()
    const session = new HostValue<Session>({ userId: 'u0', signedIn: true })
    native.provideHost('Shop', hostShop({ session }))
    const renders: (string | undefined)[] = []
    const { id, root } = open(() => {
      const value = lib.useValue(lib.useContract(shop).session)
      renders.push(value?.userId)
      return h('text', null, value?.userId ?? 'none')
    })
    installed.activityChanged!(id, false)
    expect(internal.isSurfaceActive(id)).toBe(false)
    for (let i = 1; i <= 5; i++) session.set({ userId: `u${i}`, signedIn: true })
    await settle()
    expect(renders).toEqual(['u0'])
    installed.activityChanged!(id, true)
    await settle()
    expect(renders).toEqual(['u0', 'u5'])
    expect(root.text()).toBe('u5')
  })

  test('lifecycle (last): the base\'s "will destroy" makes every later call fail with runtime-gone before native', () => {
    const { native, shop } = tokens()
    native.provideHost('Shop', hostShop())
    const consumer = lib.consume(shop)
    installed.runtimeWillDestroy!()
    let error: unknown
    try {
      consumer.translate('k')
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(lib.ContractError)
    expect((error as InstanceType<Lib['ContractError']>).reason).toBe('runtime-gone')
    const calls = native.log.length
    expect(() => consumer.translate('k')).toThrow(lib.ContractError)
    expect(native.log.length).toBe(calls)
  })
})
