import type { Contract, Prop, PropType } from '../../src/contract'

const string: PropType = { kind: 'string' }
const number: PropType = { kind: 'number' }
const boolean: PropType = { kind: 'boolean' }
const filter: PropType = { kind: 'enum', name: 'Filter', values: ['lastMonth', 'all'] }
const address: PropType = {
  kind: 'object',
  name: 'Address',
  properties: [
    { name: 'street', optional: false, type: string },
    { name: 'zip', optional: true, type: string },
  ],
}

/** Every admitted kind once: a PointsHistory example plus a nested object and arrays. */
export const pointsHistoryProps: Prop[] = [
  { name: 'userId', optional: false, type: string },
  { name: 'filter', optional: true, type: filter },
  { name: 'limit', optional: false, type: number },
  { name: 'compact', optional: false, type: boolean },
  { name: 'address', optional: true, type: address },
  { name: 'tags', optional: false, type: { kind: 'array', element: string } },
  { name: 'stops', optional: true, type: { kind: 'array', element: address } },
]

export const contract: Contract = {
  schema: 'nuib.contract/1',
  surfaces: [
    { name: 'PointsHistory', props: pointsHistoryProps },
    { name: 'Profile', props: [{ name: 'userName', optional: false, type: string }] },
  ],
  channels: [],
}

/** A manifest as `nuib package --variant dev --platform ios` writes it (only the fields the viewer reads). */
export function manifest(overrides: { engine?: string; framework?: string; facade?: string; contract?: Contract } = {}) {
  return {
    schema: 'nuib.manifest/6',
    artifact: { name: 'ShopReact', version: '1.2.0', variant: 'dev' as const },
    hashes: {
      contract: 'c'.repeat(64),
      ios: { engine: overrides.engine ?? 'e'.repeat(64), framework: overrides.framework ?? 'f'.repeat(64), facade: overrides.facade ?? 'a'.repeat(64) },
    },
    contract: overrides.contract ?? contract,
    platforms: { ios: { minimum: '16.0', module: 'ShopReact', swiftPackage: 'ios/ShopReact' } },
  }
}
