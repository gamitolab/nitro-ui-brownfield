/**
 * `flushSurface` over the real `renderRoot` of the `nitro-ui-renderer` this package resolves (the installed, patched
 * copy), through this package's real handlers. `./support/rendererRoot.ts` loads it and stubs the native globals.
 *
 * A renderer whose root handle has no `flushSync` still works: `flushSurface` runs `fn` plainly and counts it in
 * `flushUnavailableCount()` (`handlers.additions.test.ts`). On a device, `flushUnavailableCount()` from
 * `nitro-ui-brownfield/internal` must read 0 after an update made through `flushSurface`.
 */
import { describe, expect, test } from 'bun:test'
import { createElement, useLayoutEffect, useState } from 'react'
import { createSurfaceHandlers, type SurfaceHandlerDependencies } from '../handlers'
import { createSurfaceRegistry } from '../registry'
import { useRendererRoot } from './support/rendererRoot'

const ID = '7d1e5c2a-0b4f-4c3e-9a71-2f6d8e0c4b19'

const renderer = useRendererRoot()

/** Mounts `component` as surface {@linkcode ID} through this package's real handlers. */
function mountSurface(component: () => null) {
  const problems: string[] = []
  const registry = createSurfaceRegistry({ warn: () => {} })
  registry.register('Probe', component as never)
  const handlers = createSurfaceHandlers<unknown>({
    registry,
    renderRoot: renderer.renderRoot as SurfaceHandlerDependencies<unknown>['renderRoot'],
    rootOptions: { syncFirstRender: true },
    reportReady: () => {},
    reportFailed: (report) => problems.push(`failed: ${report.message}`),
    warn: (message) => problems.push(`warn: ${message}`),
  })
  handlers.mount({ surfaceId: ID, name: 'Probe', propsJson: '{}' }, renderer.controller())
  return { handlers, problems }
}

describe('flushSurface over the resolved renderer', () => {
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
    const handle = renderer.renderRoot(createElement(() => null), renderer.controller(), { syncFirstRender: true })
    handle.unmount()

    expect(typeof handle.flushSync).toBe('function')
    const result = handle.flushSync(() => {
      fnRan += 1
      return 7
    })

    expect(result).toBe(7)
    expect(fnRan).toBe(1)
  })
})
