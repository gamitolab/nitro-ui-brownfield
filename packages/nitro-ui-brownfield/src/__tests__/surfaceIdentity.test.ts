/**
 * Surface identity for a library: `useSurfaceId()` returns the id inside a surface and `undefined`
 * outside one, and never throws (unlike `useSurface()`). Rendered by a real `react-reconciler` root
 * (`./support/testRoot.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { createElement as h } from 'react'
import { SurfaceContext, useSurfaceId } from '../SurfaceContext'
import { createTestRootHandle } from './support/testRoot'

function Probe(props: { seen: (string | undefined)[] }) {
  props.seen.push(useSurfaceId())
  return null
}

describe('useSurfaceId', () => {
  test('returns the id of the surface that renders the component', () => {
    const seen: (string | undefined)[] = []
    const root = createTestRootHandle()
    root.render(h(SurfaceContext.Provider, { value: { id: 'cart-3', name: 'Cart' } }, h(Probe, { seen })))
    expect(seen).toEqual(['cart-3'])
    root.unmount()
  })

  test('returns undefined outside a surface, without throwing', () => {
    const seen: (string | undefined)[] = []
    const root = createTestRootHandle()
    root.render(h(Probe, { seen }))
    expect(seen).toEqual([undefined])
    root.unmount()
  })

  test('the innermost surface wins', () => {
    const seen: (string | undefined)[] = []
    const root = createTestRootHandle()
    root.render(
      h(SurfaceContext.Provider, { value: { id: 'outer', name: 'A' } }, h(SurfaceContext.Provider, { value: { id: 'inner', name: 'B' } }, h(Probe, { seen }))),
    )
    expect(seen).toEqual(['inner'])
    root.unmount()
  })
})
