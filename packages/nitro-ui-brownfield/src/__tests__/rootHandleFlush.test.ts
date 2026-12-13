/**
 * The mechanism of `RootHandle.flushSync(fn)`, the member `flushSurface` uses when the renderer's root handle has it.
 *
 * `./support/testRoot.ts` carries its own copy of the member over a real `react-reconciler` 0.34.0 root with a host
 * config that keeps plain objects, so these tests need nothing from the installed renderer. They pin the mechanism and
 * its edge cases; the member of the real `renderRoot`, through this package's handlers, is
 * `flushSurface.renderer.test.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { createElement as h, useLayoutEffect, useState } from 'react'
import { createTestRootHandle, settle } from './support/testRoot'

/** A component whose state setter the test calls from outside React, as a provider function called by native would. */
function Counter(props: { expose: (set: (value: number) => void) => void; onLayout?: () => void }) {
  const [value, setValue] = useState(0)
  props.expose(setValue)
  useLayoutEffect(() => {
    props.onLayout?.()
  })
  return h('text', null, String(value))
}

function mount(onLayout?: () => void) {
  const root = createTestRootHandle()
  let set: (value: number) => void = () => {}
  root.render(h(Counter, { expose: (s) => (set = s), onLayout }))
  return { root, set: (value: number) => set(value) }
}

describe('RootHandle.flushSync', () => {
  test('control: without it, a state set from outside React is not committed when the call returns', async () => {
    const { root, set } = mount()
    set(1)
    expect(root.text()).toBe('0')
    await settle()
    expect(root.text()).toBe('1')
    root.unmount()
  })

  test('updates scheduled inside fn are committed before it returns', () => {
    const { root, set } = mount()
    root.flushSync(() => set(1))
    expect(root.text()).toBe('1')
    root.unmount()
  })

  test("returns fn's value", () => {
    const { root, set } = mount()
    const value = root.flushSync(() => {
      set(2)
      return 'done'
    })
    expect(value).toBe('done')
    expect(root.text()).toBe('2')
    root.unmount()
  })

  test("fn's exception propagates, and updates scheduled before it are still committed", () => {
    const { root, set } = mount()
    expect(() =>
      root.flushSync(() => {
        set(3)
        throw new Error('nope')
      }),
    ).toThrow('nope')
    expect(root.text()).toBe('3')
    root.unmount()
  })

  test('called while this root is committing, it runs fn as a plain call and does not throw', async () => {
    let handle: ReturnType<typeof createTestRootHandle> | undefined
    let inner: string | undefined
    let first = true
    const { root, set } = mount(() => {
      if (!first || handle === undefined) return
      first = false
      // A layout effect runs inside the commit: the renderer's own flushSync would throw here.
      inner = handle.flushSync(() => {
        set(4)
        return 'plain'
      })
    })
    handle = root
    // Re-render so the layout effect runs with `handle` set.
    root.flushSync(() => set(1))
    expect(inner).toBe('plain')
    await settle()
    expect(root.text()).toBe('4')
    root.unmount()
  })

  test('after unmount, it runs fn as a plain call and returns its value', () => {
    const { root, set } = mount()
    root.unmount()
    const original = console.error
    console.error = () => {} // React may warn about an update on an unmounted component.
    try {
      expect(root.flushSync(() => {
        set(5)
        return 'after'
      })).toBe('after')
    } finally {
      console.error = original
    }
    expect(root.text()).toBe('')
  })

  test("only this root's updates are flushed: another root's updates wait", async () => {
    const a = mount()
    const b = mount()
    a.root.flushSync(() => {
      a.set(6)
      b.set(7)
    })
    expect(a.root.text()).toBe('6')
    expect(b.root.text()).toBe('0')
    await settle()
    expect(b.root.text()).toBe('7')
    a.root.unmount()
    b.root.unmount()
  })
})
