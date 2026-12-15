/**
 * The runtime lifecycle in JavaScript: "will destroy" (`../runtimeLifecycle`).
 *
 * That native calls `runtimeWillDestroy` synchronously before it drops the handlers is a native fact, tested on the
 * native side and on devices.
 */
import { describe, expect, test } from 'bun:test'
import { createRuntimeLifecycle } from '../runtimeLifecycle'

describe('runtime lifecycle in JavaScript', () => {
  test('every listener runs once, in subscription order', () => {
    const lifecycle = createRuntimeLifecycle()
    const seen: string[] = []
    lifecycle.subscribeRuntimeWillDestroy(() => seen.push('first'))
    lifecycle.subscribeRuntimeWillDestroy(() => seen.push('second'))
    lifecycle.runtimeWillDestroy()
    expect(seen).toEqual(['first', 'second'])
  })

  test('a second report does nothing', () => {
    const lifecycle = createRuntimeLifecycle()
    let calls = 0
    lifecycle.subscribeRuntimeWillDestroy(() => calls++)
    lifecycle.runtimeWillDestroy()
    lifecycle.runtimeWillDestroy()
    expect(calls).toBe(1)
  })

  test('unsubscribe stops the listener; calling it twice is harmless', () => {
    const lifecycle = createRuntimeLifecycle()
    let calls = 0
    const stop = lifecycle.subscribeRuntimeWillDestroy(() => calls++)
    stop()
    stop()
    lifecycle.runtimeWillDestroy()
    expect(calls).toBe(0)
  })

  test('a listener added after the report is never called', () => {
    const lifecycle = createRuntimeLifecycle()
    lifecycle.runtimeWillDestroy()
    let calls = 0
    const stop = lifecycle.subscribeRuntimeWillDestroy(() => calls++)
    lifecycle.runtimeWillDestroy()
    stop()
    expect(calls).toBe(0)
  })

  test('a throwing listener is reported and does not stop the others', () => {
    const warnings: string[] = []
    const lifecycle = createRuntimeLifecycle({ warn: (message) => warnings.push(message) })
    const seen: string[] = []
    lifecycle.subscribeRuntimeWillDestroy(() => {
      throw new Error('boom')
    })
    lifecycle.subscribeRuntimeWillDestroy(() => seen.push('second'))
    expect(() => lifecycle.runtimeWillDestroy()).not.toThrow()
    expect(seen).toEqual(['second'])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('boom')
  })

  test('a listener that subscribes during the report is not called in that report', () => {
    const lifecycle = createRuntimeLifecycle()
    const seen: string[] = []
    lifecycle.subscribeRuntimeWillDestroy(() => {
      seen.push('first')
      lifecycle.subscribeRuntimeWillDestroy(() => seen.push('late'))
    })
    lifecycle.runtimeWillDestroy()
    expect(seen).toEqual(['first'])
  })
})
