/**
 * `flushSurface` over the real `renderRoot` of the `nitro-ui-renderer` this package resolves (the installed, patched
 * copy), through this package's real handlers.
 *
 * `renderRoot` needs native Nitro objects, so the two globals it reads are stubbed for this file and restored after
 * it: `nitroLayout` (an inert proxy) and `__DEV__`. The components render no host view, so no native view is created.
 *
 * A renderer whose root handle has no `flushSync` still works: `flushSurface` runs `fn` plainly and counts it in
 * `flushUnavailableCount()`. On a device, `flushUnavailableCount()` from `nitro-ui-brownfield/internal` must read 0
 * after an update made through `flushSurface`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { dirname, join } from 'node:path'
import { createElement, useLayoutEffect, useState } from 'react'
import { createSurfaceHandlers, type SurfaceHandlerDependencies } from '../handlers'
import { createSurfaceRegistry } from '../registry'

/**
 * Whether the installed renderer's root handle has `flushSync`. It does not yet: the member comes with a later
 * renderer patch. Set this to `true` when it does; the first test below fails until this matches the renderer.
 */
const RENDERER_ROOT_HANDLE_CAN_FLUSH = false

type RenderRoot = SurfaceHandlerDependencies<unknown>['renderRoot']

const ID = '7d1e5c2a-0b4f-4c3e-9a71-2f6d8e0c4b19'
const STUBBED = ['nitroLayout', '__DEV__'] as const

let renderRoot: RenderRoot
// biome-ignore lint: an inert stand-in for native objects; every member returns itself.
let inert: any
const saved = new Map<string, PropertyDescriptor | undefined>()

beforeAll(async () => {
  for (const key of STUBBED) saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
  inert = new Proxy(function () {}, { get: (_t, key) => (key === Symbol.toPrimitive ? () => 0 : inert), apply: () => inert })
  Object.assign(globalThis, { nitroLayout: inert, __DEV__: false })
  // The renderer's package exports do not expose `renderRoot.ts` alone, and its root import loads native modules.
  const rendererDir = dirname(Bun.resolveSync('nitro-ui-renderer/package.json', import.meta.dir))
  renderRoot = (await import(join(rendererDir, 'src/renderRoot.ts'))).renderRoot as RenderRoot
})

afterAll(async () => {
  // The renderer schedules layout in later tasks; let them run against the stubs before restoring the globals.
  await settle()
  for (const key of STUBBED) {
    const descriptor = saved.get(key)
    if (descriptor === undefined) delete (globalThis as Record<string, unknown>)[key]
    else Object.defineProperty(globalThis, key, descriptor)
  }
})

/** Lets React commit updates scheduled from outside a render (microtasks and the scheduler's timers). */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

function controller() {
  return { view: inert, addOnSizeChangedListener: () => ({ remove() {} }) }
}

/** Mounts `component` as surface {@linkcode ID} through this package's real handlers. */
function mountSurface(component: () => null) {
  const problems: string[] = []
  const registry = createSurfaceRegistry({ warn: () => {} })
  registry.register('Probe', component as never)
  const handlers = createSurfaceHandlers<unknown>({
    registry,
    renderRoot,
    rootOptions: { syncFirstRender: true },
    reportReady: () => {},
    reportFailed: (report) => problems.push(`failed: ${report.message}`),
    warn: (message) => problems.push(`warn: ${message}`),
  })
  handlers.mount({ surfaceId: ID, name: 'Probe', propsJson: '{}' }, controller())
  return { handlers, problems }
}

describe('the resolved renderer', () => {
  test('RENDERER_ROOT_HANDLE_CAN_FLUSH says whether its root handle has flushSync', () => {
    const handle = renderRoot(createElement(() => null), controller() as never, { syncFirstRender: true } as never) as {
      unmount(): void
      flushSync?: unknown
    }
    handle.unmount()

    // A failure here means the renderer patch changed: update the constant, which enables or skips the tests below.
    expect(typeof handle.flushSync === 'function').toBe(RENDERER_ROOT_HANDLE_CAN_FLUSH)
  })

  test.skipIf(RENDERER_ROOT_HANDLE_CAN_FLUSH)('without the member, flushSurface runs fn plainly, counts it, and the update commits later', async () => {
    let setValue: (value: number) => void = () => {}
    const committed: number[] = []
    function Probe() {
      const [value, set] = useState(0)
      setValue = set
      useLayoutEffect(() => {
        committed.push(value)
      })
      return null
    }
    const { handlers, problems } = mountSurface(Probe)
    expect(problems).toEqual([])
    expect(committed).toEqual([0])

    const result = handlers.flushSurface(ID, () => {
      setValue(1)
      return 'done'
    })

    expect(result).toBe('done')
    expect(handlers.flushUnavailableCount()).toBe(1)
    expect(committed).toEqual([0])
    await settle()
    expect(committed).toEqual([0, 1])
    expect(problems).toEqual([])
    handlers.unmount(ID)
  })
})

describe.skipIf(!RENDERER_ROOT_HANDLE_CAN_FLUSH)('flushSurface over the resolved renderer (needs RootHandle.flushSync in the renderer patch)', () => {
  test('commits a state set inside fn before it returns, through the real root handle', () => {
    let setValue: (value: number) => void = () => {}
    const committed: number[] = []
    function Probe() {
      const [value, set] = useState(0)
      setValue = set
      useLayoutEffect(() => {
        committed.push(value)
      })
      return null
    }
    const { handlers, problems } = mountSurface(Probe)
    // The harness itself works: the surface mounted and committed its first render.
    expect(problems).toEqual([])
    expect(committed).toEqual([0])

    const result = handlers.flushSurface(ID, () => {
      setValue(1)
      return 'done'
    })

    expect(result).toBe('done')
    expect(handlers.flushUnavailableCount()).toBe(0)
    expect(committed).toEqual([0, 1])
    handlers.unmount(ID)
  })

  test('called while that root commits, runs fn plainly instead of throwing; its update commits right afterwards', () => {
    let setValue: (value: number) => void = () => {}
    const committed: number[] = []
    let flushSurface: (fn: () => string) => string = (fn) => fn()
    const nested: { result?: string; error?: unknown } = {}
    function Probe() {
      const [value, set] = useState(0)
      setValue = set
      useLayoutEffect(() => {
        committed.push(value)
        if (value !== 1) return
        // Inside this root's commit: React's own flushSync would throw "Cannot flush React updates during a render or
        // commit."; the handle falls back to a plain call.
        try {
          nested.result = flushSurface(() => {
            set(2)
            return 'nested'
          })
        } catch (error) {
          nested.error = error
        }
      })
      return null
    }
    const { handlers, problems } = mountSurface(Probe)
    flushSurface = (fn) => handlers.flushSurface(ID, fn)

    handlers.flushSurface(ID, () => setValue(1))

    expect(problems).toEqual([])
    expect(nested).toEqual({ result: 'nested' })
    expect(handlers.flushUnavailableCount()).toBe(0)
    expect(committed).toEqual([0, 1, 2])
    handlers.unmount(ID)
  })

  test('after unmount, the root handle runs fn plainly and returns its result', () => {
    let fnRan = 0
    const handle = renderRoot(createElement(() => null), controller() as never, { syncFirstRender: true } as never) as {
      unmount(): void
      flushSync?<T>(fn: () => T): T
    }
    handle.unmount()

    expect(typeof handle.flushSync).toBe('function')
    const result = handle.flushSync?.(() => {
      fnRan += 1
      return 7
    })

    expect(result).toBe(7)
    expect(fnRan).toBe(1)
  })
})
