import { SURFACE_NAME_PATTERN } from './registry'

/** A value that survives JSON round-trip unchanged. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

/** Props of a surface: always a JSON object at the top level. */
export type SurfaceProps = { [key: string]: JsonValue }

/** Everything a host needs to rebuild a surface. */
export interface SurfaceDescriptor {
  readonly id: string
  readonly name: string
  readonly props: SurfaceProps
}

/** Maximum size of the compact UTF-8 JSON encoding of a surface's props. */
export const MAX_PROPS_BYTES = 16384

/** Format version of the serialized descriptor. */
export const DESCRIPTOR_VERSION = 1

/** Lowercase UUID v4. */
export const SURFACE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/** A descriptor or its props break the rules of the descriptor format. */
export class SurfaceDescriptorError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SurfaceDescriptorError'
  }
}

function hasLoneSurrogate(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        index++
        continue
      }
      return true
    }
    if (code >= 0xdc00 && code <= 0xdfff) return true
  }
  return false
}

/** UTF-8 length of a string without lone surrogates. Counted by hand so it does not depend on TextEncoder. */
export function utf8ByteLength(text: string): number {
  let bytes = 0
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4
      index++
    } else bytes += 3
  }
  return bytes
}

function checkValue(value: unknown, path: string, ancestors: object[]): void {
  if (value === null || typeof value === 'boolean') return
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new SurfaceDescriptorError(`${path} is not a finite number.`)
    return
  }
  if (typeof value === 'string') {
    if (hasLoneSurrogate(value)) throw new SurfaceDescriptorError(`${path} contains a lone surrogate.`)
    return
  }
  if (typeof value !== 'object') throw new SurfaceDescriptorError(`${path} is a ${typeof value}, which JSON cannot hold.`)
  if (ancestors.includes(value)) throw new SurfaceDescriptorError(`${path} is a cycle.`)
  const nested = [...ancestors, value]
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      if (!(index in value)) throw new SurfaceDescriptorError(`${path}[${index}] is a hole.`)
      checkValue(value[index], `${path}[${index}]`, nested)
    }
    return
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new SurfaceDescriptorError(`${path} is not a plain object.`)
  }
  for (const key of Object.keys(value)) {
    if (hasLoneSurrogate(key)) throw new SurfaceDescriptorError(`${path} has a key with a lone surrogate.`)
    const child = (value as Record<string, unknown>)[key]
    if (child === undefined) throw new SurfaceDescriptorError(`${path}.${key} is undefined.`)
    checkValue(child, `${path}.${key}`, nested)
  }
}

/**
 * Checks that `value` is valid surface props: a plain JSON object of finite numbers, strings
 * without lone surrogates, booleans, null, arrays and objects, at most {@linkcode MAX_PROPS_BYTES}
 * in compact UTF-8 JSON.
 * @throws SurfaceDescriptorError
 */
export function validateSurfaceProps(value: unknown): asserts value is SurfaceProps {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new SurfaceDescriptorError('Surface props must be a JSON object.')
  }
  checkValue(value, 'props', [])
  const bytes = utf8ByteLength(JSON.stringify(value))
  if (bytes > MAX_PROPS_BYTES) {
    throw new SurfaceDescriptorError(`Surface props take ${bytes} bytes; the limit is ${MAX_PROPS_BYTES}.`)
  }
}

/**
 * Parses and validates the compact JSON of surface props.
 * @throws SurfaceDescriptorError
 */
export function parseSurfaceProps(json: string): SurfaceProps {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch (error) {
    throw new SurfaceDescriptorError(`Surface props are not JSON: ${String((error as Error)?.message ?? error)}`)
  }
  validateSurfaceProps(value)
  return value
}

/**
 * Checks the id, name and props of a descriptor.
 * @throws SurfaceDescriptorError
 */
export function validateSurfaceDescriptor(descriptor: SurfaceDescriptor): void {
  if (typeof descriptor.id !== 'string' || !SURFACE_ID_PATTERN.test(descriptor.id)) {
    throw new SurfaceDescriptorError(`Surface id ${JSON.stringify(descriptor.id)} is not a lowercase UUID v4.`)
  }
  if (typeof descriptor.name !== 'string' || !SURFACE_NAME_PATTERN.test(descriptor.name)) {
    throw new SurfaceDescriptorError(`Surface name ${JSON.stringify(descriptor.name)} must match ${SURFACE_NAME_PATTERN}.`)
  }
  validateSurfaceProps(descriptor.props)
}

/**
 * Parses the canonical serialized descriptor, `{"v":1,"id":…,"name":…,"props":{…}}`.
 * @throws SurfaceDescriptorError
 */
export function parseSurfaceDescriptor(json: string): SurfaceDescriptor {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch (error) {
    throw new SurfaceDescriptorError(`Surface descriptor is not JSON: ${String((error as Error)?.message ?? error)}`)
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new SurfaceDescriptorError('Surface descriptor must be a JSON object.')
  }
  const record = value as Record<string, unknown>
  if (record.v !== DESCRIPTOR_VERSION) {
    throw new SurfaceDescriptorError(`Unsupported surface descriptor version ${JSON.stringify(record.v)}.`)
  }
  const descriptor = {
    id: record.id as string,
    name: record.name as string,
    props: (record.props === undefined ? {} : record.props) as SurfaceProps,
  }
  validateSurfaceDescriptor(descriptor)
  return descriptor
}

/**
 * Serializes a descriptor to its canonical compact form.
 * @throws SurfaceDescriptorError
 */
export function serializeSurfaceDescriptor(descriptor: SurfaceDescriptor): string {
  validateSurfaceDescriptor(descriptor)
  return JSON.stringify({ v: DESCRIPTOR_VERSION, id: descriptor.id, name: descriptor.name, props: descriptor.props })
}
