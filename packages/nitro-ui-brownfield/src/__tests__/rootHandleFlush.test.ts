/**
 * `RootHandle.flushSync(fn)` of the renderer's real `renderRoot`, the member `flushSurface` uses: the mechanism and
 * its edge cases, on the root handle alone. `./support/rendererRoot.ts` loads the installed, patched
 * `nitro-ui-renderer` and stubs the native globals. The same member through this package's handlers is
 * `flushSurface.renderer.test.ts`.
 *
 * The components render no host view, so a commit is observed through a layout effect that records the committed
 * value.
 */
import { describe, expect, test } from 'bun:test'
import { createElement as h, useLayoutEffect, useState } from 'react'
import { settle, useRendererRoot, type RendererRootHandle } from './support/rendererRoot'

const renderer = useRendererRoot()

/** A component whose state setter the test calls from outside React, as a function called by native would. */
function Counter(props: { expose: (set: (value: number) => void) => void; onCommit: (value: number) => void }) {
  const [value, setValue] = useState(0)
  props.expose(setValue)
  useLayoutEffect(() => {
    props.onCommit(value)
  })
  return null
}

/** Mounts a counter in its own root. `committed` holds the value of each commit, in order. */
function mount(onCommit?: (value: number) => void) {
  const committed: number[] = []
  let set: (value: number) => void = () => {}
  const root: RendererRootHandle = renderer.renderRoot(
    h(Counter, {
      expose: (s) => (set = s),
      onCommit: (value) => {
        committed.push(value)
        onCommit?.(value)
      },
    }),
    renderer.controller(),
    { syncFirstRender: true },
  )
  return { root, committed, set: (value: number) => set(value) }
}

describe('RootHandle.flushSync', () => {
  test('control: without it, a state set from outside React is not committed when the call returns', async () => {
    const { root, committed, set } = mount()
    expect(committed).toEqual([0])
    set(1)
    expect(committed).toEqual([0])
    await settle()
    expect(committed).toEqual([0, 1])
    root.unmount()
  })

  test('updates scheduled inside fn are committed before it returns', () => {
    const { root, committed, set } = mount()
    root.flushSync(() => set(1))
    expect(committed).toEqual([0, 1])
    root.unmount()
  })

  test("returns fn's value", () => {
    const { root, committed, set } = mount()
    const value = root.flushSync(() => {
      set(2)
      return 'done'
    })
    expect(value).toBe('done')
    expect(committed).toEqual([0, 2])
    root.unmount()
  })

  test("fn's exception propagates, and updates scheduled before it are still committed", () => {
    const { root, committed, set } = mount()
    expect(() =>
      root.flushSync(() => {
        set(3)
        throw new Error('nope')
      }),
    ).toThrow('nope')
    expect(committed).toEqual([0, 3])
    root.unmount()
  })

  test('called while this root is committing, it runs fn as a plain call and does not throw', async () => {
    let handle: RendererRootHandle | undefined
    let inner: string | undefined
    const { root, committed, set } = mount((value) => {
      if (value !== 1 || handle === undefined) return
      // A layout effect runs inside the commit: the reconciler's own flushSync would throw here.
      inner = handle.flushSync(() => {
        set(4)
        return 'plain'
      })
    })
    handle = root
    root.flushSync(() => set(1))
    expect(inner).toBe('plain')
    await settle()
    expect(committed).toEqual([0, 1, 4])
    root.unmount()
  })

  test('after unmount, it runs fn as a plain call and returns its value', async () => {
    const { root, committed, set } = mount()
    root.unmount()
    const original = console.error
    console.error = () => {} // React may warn about an update on an unmounted component.
    try {
      expect(root.flushSync(() => {
        set(5)
        return 'after'
      })).toBe('after')
      await settle()
    } finally {
      console.error = original
    }
    expect(committed).toEqual([0])
  })

  test("only this root's updates are flushed: another root's updates wait", async () => {
    const a = mount()
    const b = mount()
    a.root.flushSync(() => {
      a.set(6)
      b.set(7)
    })
    expect(a.committed).toEqual([0, 6])
    expect(b.committed).toEqual([0])
    await settle()
    expect(b.committed).toEqual([0, 7])
    a.root.unmount()
    b.root.unmount()
  })
})
