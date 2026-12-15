/**
 * The handlers' additions for libraries: `flushSurface(surfaceId, fn)` over the stored root handle (with its fallback
 * for a handle that cannot flush), and the `onSurfaceRemoved` hook that lets the activity mirror forget a surface
 * whose root went away.
 */
import { describe, expect, test } from 'bun:test'
import { createSurfaceHandlers, type SurfaceRootHandle, type SurfaceRootOptions } from '../handlers'
import { createSurfaceRegistry } from '../registry'

const ID = '3f0c0d3e-6a55-4a8f-9c43-0c7e3b7f2a10'

function Points(_props: { memberId: string }) {
  return null
}

interface FakeRoot {
  options: SurfaceRootOptions
  flushes: number
  /** True while the fake root runs a flushed function. */
  flushing: boolean
}

function setup(options: { throwOnRender?: boolean } = {}) {
  const roots: FakeRoot[] = []
  const removed: string[] = []
  const registry = createSurfaceRegistry({ warn: () => {} })
  registry.register('Points', Points as never)
  const handlers = createSurfaceHandlers<string>({
    registry,
    renderRoot: (_element, _controller, rootOptions): SurfaceRootHandle => {
      if (options.throwOnRender === true) throw new Error('renderRoot exploded')
      const root: FakeRoot = { options: rootOptions, flushes: 0, flushing: false }
      roots.push(root)
      return {
        render: () => {},
        unmount: () => {},
        flushSync: (fn) => {
          root.flushes += 1
          root.flushing = true
          try {
            return fn()
          } finally {
            root.flushing = false
          }
        },
      }
    },
    reportReady: () => {},
    reportFailed: () => {},
    onSurfaceRemoved: (surfaceId) => removed.push(surfaceId),
    warn: () => {},
  })
  const mount = (surfaceId = ID) => handlers.mount({ surfaceId, name: 'Points', propsJson: '{"memberId":"m1"}' }, 'controller')
  return { handlers, roots, removed, mount }
}

describe('flushSurface', () => {
  test("runs fn through the surface's root handle and returns its value", () => {
    const { handlers, roots, mount } = setup()
    mount()
    let insideFlush = false
    const value = handlers.flushSurface(ID, () => {
      insideFlush = roots[0]!.flushing
      return 42
    })
    expect(value).toBe(42)
    expect(insideFlush).toBe(true)
    expect(roots[0]!.flushes).toBe(1)
  })

  test("propagates fn's exception", () => {
    const { handlers, mount } = setup()
    mount()
    expect(() =>
      handlers.flushSurface(ID, () => {
        throw new Error('nope')
      }),
    ).toThrow('nope')
  })

  test('an unknown surface runs fn as a plain call', () => {
    const { handlers, roots } = setup()
    expect(handlers.flushSurface('never-mounted', () => 'plain')).toBe('plain')
    expect(roots).toHaveLength(0)
  })

  test('after unmount, fn runs as a plain call', () => {
    const { handlers, roots, mount } = setup()
    mount()
    handlers.unmount(ID)
    expect(handlers.flushSurface(ID, () => 'plain')).toBe('plain')
    expect(roots[0]!.flushes).toBe(0)
  })

  test('after a failure, fn runs as a plain call', () => {
    const { handlers, roots, mount } = setup()
    mount()
    roots[0]!.options.onUncaughtError?.(new Error('boom'), {})
    expect(handlers.flushSurface(ID, () => 'plain')).toBe('plain')
    expect(roots[0]!.flushes).toBe(0)
  })

  test('while renderRoot runs for this surface (no handle yet), fn runs as a plain call', () => {
    // The handle is stored when renderRoot returns (handlers.ts, `surface.handle = handle`).
    const { handlers } = setup()
    let inner: string | undefined
    const registry = createSurfaceRegistry({ warn: () => {} })
    registry.register('Points', Points as never)
    const nested = createSurfaceHandlers<string>({
      registry,
      renderRoot: () => {
        inner = nested.flushSurface(ID, () => 'plain')
        return { render: () => {}, unmount: () => {}, flushSync: () => 'flushed' as never }
      },
      reportReady: () => {},
      reportFailed: () => {},
      warn: () => {},
    })
    nested.mount({ surfaceId: ID, name: 'Points', propsJson: '{"memberId":"m1"}' }, 'controller')
    expect(inner).toBe('plain')
    expect(handlers.flushSurface(ID, () => 'other handlers know nothing')).toBe('other handlers know nothing')
  })
})

describe('flushSurface while the root handle has no flush member', () => {
  function setupWithoutMember() {
    const registry = createSurfaceRegistry({ warn: () => {} })
    registry.register('Points', Points as never)
    const handlers = createSurfaceHandlers<string>({
      registry,
      // A root handle with render and unmount only, as a renderer without the flush member has.
      renderRoot: (): SurfaceRootHandle => ({ render: () => {}, unmount: () => {} }),
      reportReady: () => {},
      reportFailed: () => {},
      warn: () => {},
    })
    handlers.mount({ surfaceId: ID, name: 'Points', propsJson: '{"memberId":"m1"}' }, 'controller')
    return handlers
  }

  test('runs fn as a plain call, returns its value and counts that it could not flush', () => {
    const handlers = setupWithoutMember()
    expect(handlers.flushUnavailableCount()).toBe(0)
    expect(handlers.flushSurface(ID, () => 'plain')).toBe('plain')
    expect(handlers.flushSurface(ID, () => 'again')).toBe('again')
    expect(handlers.flushUnavailableCount()).toBe(2)
  })

  test("propagates fn's exception and still counts the call", () => {
    const handlers = setupWithoutMember()
    expect(() =>
      handlers.flushSurface(ID, () => {
        throw new Error('nope')
      }),
    ).toThrow('nope')
    expect(handlers.flushUnavailableCount()).toBe(1)
  })

  test('plain calls with no handle (unknown, unmounted) are not counted', () => {
    const handlers = setupWithoutMember()
    handlers.flushSurface('never-mounted', () => {})
    handlers.unmount(ID)
    handlers.flushSurface(ID, () => {})
    expect(handlers.flushUnavailableCount()).toBe(0)
  })

  test('a handle with the member is not counted', () => {
    const { handlers, mount } = setup()
    mount()
    handlers.flushSurface(ID, () => {})
    expect(handlers.flushUnavailableCount()).toBe(0)
  })
})

describe('onSurfaceRemoved', () => {
  test('is called once when native unmounts a surface', () => {
    const { handlers, removed, mount } = setup()
    mount()
    handlers.unmount(ID)
    handlers.unmount(ID)
    expect(removed).toEqual([ID])
  })

  test('is called once when a surface fails after mounting', () => {
    const { removed, roots, mount } = setup()
    mount()
    roots[0]!.options.onUncaughtError?.(new Error('boom'), {})
    expect(removed).toEqual([ID])
  })

  test('is called when renderRoot throws for a surface that had an entry', () => {
    const { removed, mount } = setup({ throwOnRender: true })
    mount()
    expect(removed).toEqual([ID])
  })

  test('is not called for a mount request that never created an entry (unregistered name)', () => {
    const { handlers, removed } = setup()
    handlers.mount({ surfaceId: ID, name: 'Missing', propsJson: '{}' }, 'controller')
    expect(removed).toEqual([])
  })
})
