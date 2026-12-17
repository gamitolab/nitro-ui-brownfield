import { expect, test } from 'bun:test'
import { offending } from './check-words'

test('the explicit form passes', () => {
  expect(offending('let shown = try surface.consume(Orders.self).showOrder(id: "A-42")')).toBeUndefined()
  expect(offending('val who = editorSurface.consume(Orders).whoAnswers()')).toBeUndefined()
})

test("the base's names a host needs to open a screen pass", () => {
  expect(offending('let screen = SurfaceViewController(descriptor: try SurfaceDescriptor(name: "OrdersScreen"))')).toBeUndefined()
  expect(offending("registerSurface('OrdersScreen', OrdersScreen)")).toBeUndefined()
  expect(offending('SurfaceFragment.newInstance(SurfaceDescriptor.create("PlainScreen"))')).toBeUndefined()
})

test('any other use of either word fails, in any case', () => {
  expect(offending('// the surface is covered')).toBe('// the surface is covered')
  expect(offending('val parent = FragmentContainerView(this)')).toBeDefined()
  expect(offending('fun onCreateView(container: ViewGroup?)')).toBeDefined()
  expect(offending('const SURFACE_ID = 1')).toBeDefined()
  expect(offending('let host: any SurfaceHost')).toBeDefined()
})
