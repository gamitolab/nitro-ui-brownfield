import { describe, expect, test } from 'bun:test'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { createSurfaceHandlers, FirstCommitProbe, type FailureReport, type SurfaceRootOptions } from '../handlers'
import { createSurfaceRegistry } from '../registry'
import { SurfaceContext } from '../SurfaceContext'

const ID = '3f0c0d3e-6a55-4a8f-9c43-0c7e3b7f2a10'
const OTHER_ID = '0b9a7d64-2f3c-4e1a-8b5d-6c7e8f9a0b1c'

function Points(_props: { memberId: string }) {
  return null
}

interface FakeRoot {
  controller: string
  options: SurfaceRootOptions
  elements: ReactElement[]
  unmounts: number
}

/** Finds the first element of `type` in a tree of elements. */
function find(node: ReactNode, type: unknown): ReactElement<any> | undefined {
  if (!isValidElement(node)) return undefined
  if (node.type === type) return node
  const children = (node.props as { children?: ReactNode }).children
  const list = Array.isArray(children) ? children : [children]
  for (const child of list) {
    const found = find(child, type)
    if (found) return found
  }
  return undefined
}

type Behaviour = 'async' | 'sync-commit' | 'sync-error' | 'throw'

function setup(behaviour: Behaviour = 'async') {
  const roots: FakeRoot[] = []
  const ready: string[] = []
  const failed: FailureReport[] = []
  const warnings: string[] = []
  const registry = createSurfaceRegistry({ warn: () => {} })
  registry.register('Points', Points as never)
  const handlers = createSurfaceHandlers<string>({
    registry,
    renderRoot: (element, controller, options) => {
      if (behaviour === 'throw') throw new Error('renderRoot exploded')
      const root: FakeRoot = { controller, options, elements: [element], unmounts: 0 }
      roots.push(root)
      if (behaviour === 'sync-commit') commitOf(root)
      if (behaviour === 'sync-error') options.onUncaughtError?.(new Error('boom'), {})
      return {
        render: (next) => root.elements.push(next),
        unmount: () => {
          root.unmounts += 1
        },
      }
    },
    reportReady: (id) => ready.push(id),
    reportFailed: (report) => failed.push(report),
    warn: (message) => warnings.push(message),
  })
  return { handlers, roots, ready, failed, warnings, registry }
}

/** Simulates React committing the latest element of a root: runs the probe's layout effect. */
function commitOf(root: FakeRoot) {
  const element = root.elements[root.elements.length - 1]
  const probe = find(element, FirstCommitProbe)
  if (!probe) throw new Error('no FirstCommitProbe in the tree')
  probe.props.onFirstCommit()
}

function mount(handlers: ReturnType<typeof setup>['handlers'], id = ID, name = 'Points', propsJson = '{"memberId":"m-42"}') {
  handlers.mount({ surfaceId: id, name, propsJson }, `vc-${id}`)
}

describe('mount', () => {
  test('renders the registered component with the parsed props into the given controller', () => {
    const { handlers, roots } = setup()
    mount(handlers)
    expect(roots).toHaveLength(1)
    expect(roots[0].controller).toBe(`vc-${ID}`)
    expect(roots[0].options.identifierPrefix).toBe(`bf-${ID}-`)
    const component = find(roots[0].elements[0], Points)
    expect(component?.props).toEqual({ memberId: 'm-42' })
    const context = find(roots[0].elements[0], SurfaceContext.Provider)
    expect(context?.props.value).toEqual({ id: ID, name: 'Points' })
    expect(handlers.stateOf(ID)).toBe('mounting')
  })

  test('an unknown surface name reports surface-not-registered and renders nothing', () => {
    const { handlers, roots, failed } = setup()
    mount(handlers, ID, 'Missing')
    expect(roots).toHaveLength(0)
    expect(failed).toHaveLength(1)
    expect(failed[0].surfaceId).toBe(ID)
    expect(failed[0].cause).toBe('surface-not-registered')
    expect(failed[0].message).toContain('Missing')
    expect(handlers.stateOf(ID)).toBeUndefined()
  })

  test('props that are not valid JSON report render-exception', () => {
    const { handlers, roots, failed } = setup()
    mount(handlers, ID, 'Points', '{')
    expect(roots).toHaveLength(0)
    expect(failed.map((report) => report.cause)).toEqual(['render-exception'])
    expect(handlers.stateOf(ID)).toBeUndefined()
  })

  test('props are parsed before the name is looked up', () => {
    const { handlers, failed } = setup()
    mount(handlers, ID, 'Missing', '{')
    expect(failed.map((report) => report.cause)).toEqual(['render-exception'])
  })

  test('invalid or oversized props report render-exception', () => {
    for (const propsJson of ['[]', 'null', `{"a":"${'x'.repeat(16384)}"}`]) {
      const { handlers, roots, failed } = setup()
      mount(handlers, ID, 'Points', propsJson)
      expect(roots).toHaveLength(0)
      expect(failed.map((report) => report.cause)).toEqual(['render-exception'])
    }
  })

  test('a renderRoot that throws reports render-exception and never throws to native', () => {
    const { handlers, failed } = setup('throw')
    expect(() => mount(handlers)).not.toThrow()
    expect(failed).toHaveLength(1)
    expect(failed[0].cause).toBe('render-exception')
    expect(failed[0].message).toBe('renderRoot exploded')
    expect(typeof failed[0].stack).toBe('string')
  })

  test('a second mount of a live id is ignored with a warning', () => {
    const { handlers, roots, warnings } = setup()
    mount(handlers)
    mount(handlers)
    expect(roots).toHaveLength(1)
    expect(warnings).toHaveLength(1)
  })

  test('passes extra root options through, so a renderer option can be added later', () => {
    const roots: SurfaceRootOptions[] = []
    const registry = createSurfaceRegistry({ warn: () => {} })
    registry.register('Points', Points as never)
    const handlers = createSurfaceHandlers<string>({
      registry,
      renderRoot: (_element, _controller, options) => {
        roots.push(options)
        return { render: () => {}, unmount: () => {} }
      },
      rootOptions: { sync: true } as Record<string, unknown>,
      reportReady: () => {},
      reportFailed: () => {},
    })
    mount(handlers)
    expect((roots[0] as Record<string, unknown>).sync).toBe(true)
    expect(roots[0].identifierPrefix).toBe(`bf-${ID}-`)
  })
})

describe('state transitions', () => {
  test('mounting → live on the first commit, reported once (asynchronous first commit)', () => {
    const { handlers, roots, ready } = setup()
    mount(handlers)
    expect(ready).toEqual([])
    commitOf(roots[0])
    commitOf(roots[0])
    expect(ready).toEqual([ID])
    expect(handlers.stateOf(ID)).toBe('live')
  })

  test('mounting → live when the first commit happens inside renderRoot (synchronous first commit)', () => {
    const { handlers, ready } = setup('sync-commit')
    mount(handlers)
    expect(ready).toEqual([ID])
    expect(handlers.stateOf(ID)).toBe('live')
  })

  test('live → live on update: the same root re-renders with the new props', () => {
    const { handlers, roots } = setup()
    mount(handlers)
    commitOf(roots[0])
    handlers.update(ID, '{"memberId":"m-43"}')
    expect(roots).toHaveLength(1)
    expect(roots[0].elements).toHaveLength(2)
    expect(find(roots[0].elements[1], Points)?.props).toEqual({ memberId: 'm-43' })
    expect(handlers.stateOf(ID)).toBe('live')
  })

  test('live → failed on an uncaught render error: reports render-exception and unmounts only that root', () => {
    const { handlers, roots, failed } = setup()
    mount(handlers)
    mount(handlers, OTHER_ID)
    commitOf(roots[0])
    commitOf(roots[1])
    const error = new Error('render failed')
    roots[0].options.onUncaughtError?.(error, { componentStack: '\n    in Points' })
    expect(failed).toEqual([{ surfaceId: ID, cause: 'render-exception', message: 'render failed', stack: error.stack }])
    expect(roots[0].unmounts).toBe(1)
    expect(roots[1].unmounts).toBe(0)
    expect(handlers.stateOf(ID)).toBeUndefined()
    expect(handlers.stateOf(OTHER_ID)).toBe('live')
  })

  test('mounting → failed when the render error happens inside renderRoot', () => {
    const { handlers, roots, failed, ready } = setup('sync-error')
    mount(handlers)
    expect(failed.map((report) => report.cause)).toEqual(['render-exception'])
    expect(roots[0].unmounts).toBe(1)
    expect(ready).toEqual([])
    expect(handlers.stateOf(ID)).toBeUndefined()
  })

  test('a non-Error thrown value is reported by its string', () => {
    const { handlers, roots, failed } = setup()
    mount(handlers)
    roots[0].options.onUncaughtError?.('plain string', {})
    expect(failed[0].message).toBe('plain string')
    expect(failed[0].stack).toBeUndefined()
  })

  test('no ready after a failure', () => {
    const { handlers, roots, ready } = setup()
    mount(handlers)
    roots[0].options.onUncaughtError?.(new Error('x'), {})
    commitOf(roots[0])
    expect(ready).toEqual([])
  })

  test('a second error of the same root is reported once', () => {
    const { handlers, roots, failed } = setup()
    mount(handlers)
    roots[0].options.onUncaughtError?.(new Error('x'), {})
    roots[0].options.onUncaughtError?.(new Error('y'), {})
    expect(failed).toHaveLength(1)
    expect(roots[0].unmounts).toBe(1)
  })

  test('failed → mounting on a new mount of the same id (retry)', () => {
    const { handlers, roots, ready } = setup()
    mount(handlers)
    roots[0].options.onUncaughtError?.(new Error('x'), {})
    mount(handlers)
    expect(roots).toHaveLength(2)
    expect(handlers.stateOf(ID)).toBe('mounting')
    commitOf(roots[1])
    expect(ready).toEqual([ID])
  })

  test('live → closed on unmount: the root is unmounted and the entry deleted', () => {
    const { handlers, roots } = setup()
    mount(handlers)
    commitOf(roots[0])
    handlers.unmount(ID)
    expect(roots[0].unmounts).toBe(1)
    expect(handlers.stateOf(ID)).toBeUndefined()
  })

  test('mounting → closed on unmount: no ready afterwards', () => {
    const { handlers, roots, ready } = setup()
    mount(handlers)
    handlers.unmount(ID)
    commitOf(roots[0])
    expect(ready).toEqual([])
    expect(handlers.stateOf(ID)).toBeUndefined()
  })

  test('failed → closed on unmount without unmounting the root again', () => {
    const { handlers, roots } = setup()
    mount(handlers)
    roots[0].options.onUncaughtError?.(new Error('x'), {})
    handlers.unmount(ID)
    expect(roots[0].unmounts).toBe(1)
    expect(handlers.stateOf(ID)).toBeUndefined()
  })

  test('no failure report after unmount', () => {
    const { handlers, roots, failed } = setup()
    mount(handlers)
    handlers.unmount(ID)
    roots[0].options.onUncaughtError?.(new Error('late'), {})
    expect(failed).toEqual([])
  })

  test('a mount after unmount starts a new root and still reports', () => {
    const { handlers, roots, ready } = setup()
    mount(handlers)
    handlers.unmount(ID)
    mount(handlers)
    expect(roots).toHaveLength(2)
    commitOf(roots[0])
    expect(ready).toEqual([])
    commitOf(roots[1])
    expect(ready).toEqual([ID])
  })
})

describe('update and unmount edge cases', () => {
  test('update after unmount is ignored with a warning', () => {
    const { handlers, roots, warnings } = setup()
    mount(handlers)
    handlers.unmount(ID)
    handlers.update(ID, '{"memberId":"m-43"}')
    expect(roots[0].elements).toHaveLength(1)
    expect(warnings).toHaveLength(1)
  })

  test('update of an unknown id is ignored with a warning', () => {
    const { handlers, warnings } = setup()
    handlers.update(ID, '{}')
    expect(warnings).toHaveLength(1)
  })

  test('update with invalid props keeps the current tree and warns', () => {
    const { handlers, roots, warnings, failed } = setup()
    mount(handlers)
    commitOf(roots[0])
    handlers.update(ID, '[]')
    expect(roots[0].elements).toHaveLength(1)
    expect(warnings).toHaveLength(1)
    expect(failed).toEqual([])
    expect(handlers.stateOf(ID)).toBe('live')
  })

  test('update uses the component registered at that moment', () => {
    const { handlers, roots, registry } = setup()
    function Replacement() {
      return null
    }
    mount(handlers)
    registry.register('Points', Replacement as never)
    handlers.update(ID, '{"memberId":"m-43"}')
    expect(find(roots[0].elements[1], Replacement)).toBeDefined()
  })

  test('unmount is idempotent', () => {
    const { handlers, roots } = setup()
    mount(handlers)
    handlers.unmount(ID)
    handlers.unmount(ID)
    expect(roots[0].unmounts).toBe(1)
    expect(handlers.stateOf(ID)).toBeUndefined()
  })

  test('unmount of an unknown id is ignored', () => {
    const { handlers, warnings } = setup()
    expect(() => handlers.unmount(ID)).not.toThrow()
    expect(warnings).toEqual([])
  })

  test('handlers never throw to native when a report throws', () => {
    const registry = createSurfaceRegistry({ warn: () => {} })
    const handlers = createSurfaceHandlers<string>({
      registry,
      renderRoot: () => ({ render: () => {}, unmount: () => {} }),
      reportReady: () => {
        throw new Error('native gone')
      },
      reportFailed: () => {
        throw new Error('native gone')
      },
      warn: () => {},
    })
    expect(() => mount(handlers, ID, 'Missing')).not.toThrow()
  })
})
