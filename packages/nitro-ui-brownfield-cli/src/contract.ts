import { sha256 } from './hash'

/**
 * The contract of a React project: what the native app can open and with which props (map, sections 7 and 8).
 * It is read from the TypeScript sources (contract-reader.ts) and is independent of any output language: the
 * Swift and Kotlin emitters, the manifest and the contract hash all take this shape.
 *
 * `channels` lists the typed two-way contracts of the project (the `nitro-ui-brownfield-contract` library), one entry
 * per contract with the hash its generator gives it. It is empty for a project without contracts, and it has always
 * been part of the hash, so a project without contracts keeps the hash it had.
 */
export const CONTRACT_SCHEMA = 'nuib.contract/1'

/** A prop's type: only what fits in JSON (the admitted props). */
export type PropType =
  | { kind: 'string' }
  | { kind: 'number' }
  | { kind: 'boolean' }
  /** A union of string literals; `values` in declaration order. */
  | { kind: 'enum'; name: string; values: string[] }
  /** A nested object; its own properties follow the same rules. */
  | { kind: 'object'; name: string; properties: Prop[] }
  | { kind: 'array'; element: PropType }

export interface Prop {
  name: string
  /** Optional in TypeScript (`?:` or `T | undefined`): a parameter with a default value in Swift and Kotlin. */
  optional: boolean
  type: PropType
}

export interface Surface {
  /** The registered name, as passed to `registerSurface`. */
  name: string
  /** In declaration order: Swift argument labels are positional, so the order is part of the contract. */
  props: Prop[]
}

/** One typed two-way contract of the project: its name and the hash of its canonical form, from the library's generator. */
export interface Channel {
  name: string
  hash: string
}

export interface Contract {
  schema: typeof CONTRACT_SCHEMA
  /** Sorted by name. */
  surfaces: Surface[]
  /** The project's contracts, sorted by name; empty for a project without contracts. */
  channels: Channel[]
}

/**
 * SHA-256 over the canonical JSON of the contract: surface names and each props schema (names, types,
 * optionality and order), and each contract's name and hash. Surfaces and contracts are sorted by name, so
 * registration order does not count; source locations are not part of the model, so moving code does not change it.
 */
export function contractHash(contract: Contract): string {
  const surfaces = [...contract.surfaces].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const channels = [...contract.channels].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).map(({ name, hash }) => ({ name, hash }))
  return sha256(JSON.stringify({ schema: contract.schema, surfaces: surfaces.map(canonicalSurface), channels }))
}

function canonicalSurface(surface: Surface) {
  return { name: surface.name, props: surface.props.map(canonicalProp) }
}

function canonicalProp(prop: Prop) {
  return { name: prop.name, optional: prop.optional, type: canonicalType(prop.type) }
}

function canonicalType(type: PropType): unknown {
  switch (type.kind) {
    case 'enum':
      return { kind: type.kind, name: type.name, values: type.values }
    case 'object':
      return { kind: type.kind, name: type.name, properties: type.properties.map(canonicalProp) }
    case 'array':
      return { kind: type.kind, element: canonicalType(type.element) }
    default:
      return { kind: type.kind }
  }
}

/** Named types (enums and objects) reachable from a surface's props, each once, in first-use order. */
export function namedTypes(surface: Surface): Extract<PropType, { name: string }>[] {
  const found = new Map<string, Extract<PropType, { name: string }>>()
  const visit = (type: PropType) => {
    if (type.kind === 'array') return visit(type.element)
    if (type.kind !== 'enum' && type.kind !== 'object') return
    if (found.has(type.name)) return
    found.set(type.name, type)
    if (type.kind === 'object') for (const property of type.properties) visit(property.type)
  }
  for (const prop of surface.props) visit(prop.type)
  return [...found.values()]
}
