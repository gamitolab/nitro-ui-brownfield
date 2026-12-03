import { describe, expect, test } from 'bun:test'
import {
  MAX_PROPS_BYTES,
  parseSurfaceDescriptor,
  parseSurfaceProps,
  serializeSurfaceDescriptor,
  SurfaceDescriptorError,
  validateSurfaceProps,
} from '../descriptor'

const id = '3f0c0d3e-6a55-4a8f-9c43-0c7e3b7f2a10'
const canonical = `{"v":1,"id":"${id}","name":"PointsHistory","props":{"memberId":"m-42","showHeader":true}}`

describe('props validation', () => {
  test('accepts a JSON object of JSON values', () => {
    expect(() => validateSurfaceProps({ a: null, b: true, c: 1.5, d: 'x', e: [1, { f: [] }], g: {} })).not.toThrow()
  })

  test('rejects a top level that is not an object', () => {
    for (const value of [null, [], 'text', 1, true, undefined]) {
      expect(() => validateSurfaceProps(value)).toThrow(SurfaceDescriptorError)
    }
  })

  test('rejects values JSON cannot round-trip', () => {
    const cycle: Record<string, unknown> = {}
    cycle.self = cycle
    const invalid: unknown[] = [
      { a: undefined },
      { a: Number.NaN },
      { a: Number.POSITIVE_INFINITY },
      { a: Number.NEGATIVE_INFINITY },
      { a: () => 1 },
      { a: new Date(0) },
      { a: new Uint8Array(1) },
      { a: [1, undefined] },
      { a: { b: Number.NaN } },
      { a: '\uD800' },
      { '\uDC00': 1 },
      { a: 1n },
      { a: Symbol('s') },
      cycle,
    ]
    for (const value of invalid) {
      expect(() => validateSurfaceProps(value)).toThrow(SurfaceDescriptorError)
    }
  })

  test('accepts props whose compact UTF-8 encoding is exactly 16 KiB', () => {
    expect(MAX_PROPS_BYTES).toBe(16384)
    // {"a":"..."} is 8 bytes of structure.
    const props = { a: 'x'.repeat(MAX_PROPS_BYTES - 8) }
    expect(() => validateSurfaceProps(props)).not.toThrow()
  })

  test('rejects props whose compact UTF-8 encoding exceeds 16 KiB', () => {
    const props = { a: 'x'.repeat(MAX_PROPS_BYTES - 7) }
    expect(() => validateSurfaceProps(props)).toThrow(SurfaceDescriptorError)
  })

  test('counts multi-byte characters by their UTF-8 length', () => {
    // "é" is 2 bytes and "😀" is 4 bytes in UTF-8.
    const fits = { a: 'é'.repeat((MAX_PROPS_BYTES - 8) / 2) }
    const tooBig = { a: '😀'.repeat((MAX_PROPS_BYTES - 8) / 4 + 1) }
    expect(() => validateSurfaceProps(fits)).not.toThrow()
    expect(() => validateSurfaceProps(tooBig)).toThrow(SurfaceDescriptorError)
  })

  test('parseSurfaceProps rejects text that is not JSON', () => {
    expect(() => parseSurfaceProps('{')).toThrow(SurfaceDescriptorError)
    expect(parseSurfaceProps('{"a":1}')).toEqual({ a: 1 })
  })
})

describe('descriptor', () => {
  test('parses the canonical serialized form', () => {
    expect(parseSurfaceDescriptor(canonical)).toEqual({
      id,
      name: 'PointsHistory',
      props: { memberId: 'm-42', showHeader: true },
    })
  })

  test('serializes to compact canonical JSON', () => {
    const descriptor = parseSurfaceDescriptor(canonical)
    expect(serializeSurfaceDescriptor(descriptor)).toBe(canonical)
  })

  test('props default to an empty object', () => {
    const descriptor = parseSurfaceDescriptor(`{"v":1,"id":"${id}","name":"A"}`)
    expect(descriptor.props).toEqual({})
  })

  test('rejects another format version', () => {
    expect(() => parseSurfaceDescriptor(canonical.replace('"v":1', '"v":2'))).toThrow(SurfaceDescriptorError)
    expect(() => parseSurfaceDescriptor(canonical.replace('"v":1,', ''))).toThrow(SurfaceDescriptorError)
  })

  test('rejects an id that is not a lowercase UUID v4', () => {
    for (const bad of [id.toUpperCase(), 'not-a-uuid', '3f0c0d3e-6a55-1a8f-9c43-0c7e3b7f2a10', '3f0c0d3e-6a55-4a8f-7c43-0c7e3b7f2a10']) {
      expect(() => parseSurfaceDescriptor(canonical.replace(id, bad))).toThrow(SurfaceDescriptorError)
    }
  })

  test('rejects an invalid name', () => {
    expect(() => parseSurfaceDescriptor(canonical.replace('PointsHistory', '9Points'))).toThrow(SurfaceDescriptorError)
  })

  test('rejects invalid or oversized props', () => {
    expect(() => parseSurfaceDescriptor(`{"v":1,"id":"${id}","name":"A","props":[]}`)).toThrow(SurfaceDescriptorError)
    const big = JSON.stringify({ v: 1, id, name: 'A', props: { a: 'x'.repeat(MAX_PROPS_BYTES) } })
    expect(() => parseSurfaceDescriptor(big)).toThrow(SurfaceDescriptorError)
  })

  test('serialize refuses an invalid descriptor', () => {
    expect(() => serializeSurfaceDescriptor({ id, name: 'A', props: { a: Number.NaN } })).toThrow(SurfaceDescriptorError)
  })
})
