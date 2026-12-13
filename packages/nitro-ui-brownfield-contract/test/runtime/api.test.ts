import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement as h } from 'react'
import * as root from '../../src/index'
import { ContractError, consume, provide, useContract, useProvide } from '../../src/index'
import { PUBLIC_API } from '../../src/runtime/names'
import { parseNativeFailure } from '../../src/runtime/errors'
import { createTestRoot } from './support/renderer'
import { Boundary, setup } from './support/setup'
import { FakeNative } from './support/fakes'
import { ORDERS, SHOP, type OrdersShape, type ShopShape } from './support/setup'
import { teardown } from './support/setup'

afterEach(teardown)

const PKG = join(import.meta.dir, '..', '..')

/** Every name the package root exports, values and types, read from `src/index.ts`. */
function exportedNames(): string[] {
  const text = readFileSync(join(PKG, 'src', 'index.ts'), 'utf8')
  const names: string[] = []
  for (const block of text.matchAll(/export (?:type )?\{([^}]*)\}/g)) {
    for (const part of block[1]!.split(',')) {
      const name = part.trim().replace(/^type /, '').split(/\s+as\s+/).at(-1)!.trim()
      if (name !== '') names.push(name)
    }
  }
  return names
}

describe('public API', () => {
  test('the root exports the React-side API, named from the runtime names module', () => {
    expect(Object.keys(root).sort()).toEqual(
      [PUBLIC_API.consumeHook, PUBLIC_API.consume, PUBLIC_API.valueHook, PUBLIC_API.provideHook, PUBLIC_API.provide, PUBLIC_API.providedValue, PUBLIC_API.error].sort(),
    )
    const names = exportedNames()
    for (const name of Object.values(PUBLIC_API)) if (name !== PUBLIC_API.enabledOption) expect(names).toContain(name)
  })

  test('no exported name of the runtime says surface or container', () => {
    const names = exportedNames()
    expect(names.length).toBeGreaterThan(10)
    expect(names.filter((n) => /surface|container/i.test(n))).toEqual([])
    expect(Object.keys(root).filter((n) => /surface|container/i.test(n))).toEqual([])
  })

  test('the README usage section writes neither word', () => {
    const readme = readFileSync(join(PKG, 'README.md'), 'utf8')
    const start = readme.indexOf('## Using it from React')
    expect(start).toBeGreaterThan(-1)
    const section = readme.slice(start, readme.indexOf('\n## ', start + 1) === -1 ? undefined : readme.indexOf('\n## ', start + 1))
    expect(section.split('\n').filter((l) => /surface|container/i.test(l) && !/surface\.consume/.test(l))).toEqual([])
  })
})

describe('the binding point', () => {
  test('using the runtime unbound fails loudly with the typed error', () => {
    const native = new FakeNative()
    const shop = native.token<ShopShape>({ ...SHOP, members: { ...SHOP.members } })
    let error: unknown
    try {
      consume(shop)
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(ContractError)
    expect((error as ContractError).reason).toBe('runtime-gone')
    expect((error as Error).message).toContain('not bound')
    expect(native.log).toEqual([])
  })

  test('a hook used unbound fails the render with the typed error', () => {
    const native = new FakeNative()
    const shop = native.token<ShopShape>({ ...SHOP, members: { ...SHOP.members } })
    const errors: unknown[] = []
    function A() {
      useContract(shop)
      return null
    }
    createTestRoot().render(h(Boundary, { onError: (e) => errors.push(e) }, h(A)))
    expect((errors[0] as ContractError).reason).toBe('runtime-gone')
  })
})

describe('runtime lifecycle', () => {
  test('after "will destroy", calls fail with runtime-gone before reaching native', async () => {
    const { native, base, shop } = setup()
    const s = consume(shop)
    base.fireWillDestroy()
    expect(() => s.translate('k')).toThrow(ContractError)
    try {
      s.translate('k')
    } catch (e) {
      expect((e as ContractError).reason).toBe('runtime-gone')
    }
    const rejected = await s.getAccessToken().then(
      () => undefined,
      (e: unknown) => e,
    )
    expect((rejected as ContractError).reason).toBe('runtime-gone')
    expect(() => consume(shop)).toThrow(ContractError)
    expect(native.log.filter((l) => l.startsWith('call '))).toEqual([])
  })

  test('after "will destroy", module-level lines are dropped without calling native, and provide fails', () => {
    const { native, base, orders } = setup()
    const impl = { showOrder: () => true, loadOrder: async () => 'x', logOrder: () => {}, status: 'idle' }
    const provision = provide(orders, impl)
    base.fireWillDestroy()
    provision.withdraw()
    provision.setEnabled(false)
    expect(native.log).toEqual(['provide Orders bbbb - true'])
    expect(() => provide(orders, impl)).toThrow(ContractError)
  })

  test('after "will destroy", a stored React function fails with runtime-gone and a component unmount calls no native withdraw', () => {
    const { native, base, orders } = setup()
    function Screen() {
      useProvide(orders, { showOrder: () => true, loadOrder: async () => 'x', logOrder: () => {}, status: 'idle' })
      return null
    }
    const r = createTestRoot()
    r.render(base.inside('s1', h(Screen)))
    const stored = native.lines[0]!.functions
    base.fireWillDestroy()
    expect(() => (stored.showOrder as (id: string) => boolean)('A')).toThrow(ContractError)
    r.unmount()
    expect(native.log.filter((l) => l.startsWith('withdraw '))).toEqual([])
  })

  test('a late call into a dropped React provider crosses to native as runtime-gone, with the marked message', () => {
    const { native, base, orders } = setup()
    provide(orders, { showOrder: () => true, loadOrder: async () => 'x', logOrder: () => {}, status: 'idle' })
    const stored = native.lines[0]!.functions
    base.fireWillDestroy()
    let thrown: unknown
    try {
      ;(stored.showOrder as (id: string) => boolean)('A')
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(ContractError)
    expect((thrown as ContractError).reason).toBe('runtime-gone')
    // What native reads: the marker and its payload, not the plain text (which would read as provider-failed).
    expect(parseNativeFailure((thrown as Error).message)).toMatchObject({ reason: 'runtime-gone', contract: 'Orders', member: 'showOrder' })
  })

  test('after "will destroy", React-provided values stop notifying native listeners', () => {
    const { native, base, orders } = setup()
    function Screen({ status }: { status: string }) {
      useProvide(orders, { showOrder: () => true, loadOrder: async () => 'x', logOrder: () => {}, status })
      return null
    }
    const r = createTestRoot()
    r.render(base.inside('s1', h(Screen, { status: 'a' })))
    const seen: unknown[] = []
    native.callReact('Orders', 'addOnStatusChangedListener', (v: unknown) => seen.push(v))
    base.fireWillDestroy()
    r.render(base.inside('s1', h(Screen, { status: 'b' })))
    expect(seen).toEqual([])
  })

  test('the hash of the token is sent with every registration', () => {
    const { native } = setup()
    const other = native.token<OrdersShape>({ ...ORDERS, binaryHash: 'dddd', members: { ...ORDERS.members } })
    provide(other, { showOrder: () => true, loadOrder: async () => 'x', logOrder: () => {}, status: 'idle' })
    expect(native.log).toEqual(['provide Orders dddd - true'])
  })
})
