import { describe, expect, test } from 'bun:test'
import { createSurfaceRegistry, SURFACE_NAME_PATTERN } from '../registry'

function Hello() {
  return null
}
function Other() {
  return null
}

function setup() {
  const warnings: string[] = []
  const registry = createSurfaceRegistry({ warn: (message) => warnings.push(message) })
  return { registry, warnings }
}

describe('registerSurface', () => {
  test('registers a component under a valid name', () => {
    const { registry, warnings } = setup()
    registry.register('PointsHistory', Hello)
    expect(registry.get('PointsHistory')).toBe(Hello)
    expect(warnings).toEqual([])
  })

  test('rejects a name that does not match SURFACE_NAME_PATTERN with a TypeError', () => {
    const { registry } = setup()
    for (const name of ['', '1abc', '_abc', 'has space', 'a'.repeat(65), 'emoji😀']) {
      expect(() => registry.register(name, Hello)).toThrow(TypeError)
      expect(registry.get(name)).toBeUndefined()
    }
  })

  test('accepts the boundaries of SURFACE_NAME_PATTERN', () => {
    const { registry } = setup()
    for (const name of ['a', 'A.b-c_d9', 'a'.repeat(64)]) {
      expect(() => registry.register(name, Hello)).not.toThrow()
    }
    expect(SURFACE_NAME_PATTERN.source).toBe('^[A-Za-z][A-Za-z0-9_.-]{0,63}$')
  })

  test('a duplicate registration replaces the component and warns once', () => {
    const { registry, warnings } = setup()
    registry.register('Profile', Hello)
    registry.register('Profile', Other)
    expect(registry.get('Profile')).toBe(Other)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('Profile')
  })

  test('an unknown name has no component', () => {
    const { registry } = setup()
    expect(registry.get('Missing')).toBeUndefined()
  })
})
