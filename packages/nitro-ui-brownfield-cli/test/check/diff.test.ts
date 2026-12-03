import { describe, expect, test } from 'bun:test'
import { type Change, diffContracts, diffPackaging } from '../../src/check/diff'
import { CONTRACT_SCHEMA, type Contract, type Prop, type PropType, type Surface } from '../../src/contract'

const string: PropType = { kind: 'string' }
const number: PropType = { kind: 'number' }
const required = (name: string, type: PropType = string): Prop => ({ name, optional: false, type })
const optional = (name: string, type: PropType = string): Prop => ({ name, optional: true, type })
const contract = (...surfaces: Surface[]): Contract => ({ schema: CONTRACT_SCHEMA, surfaces, channels: [] })
const surface = (name: string, ...props: Prop[]): Surface => ({ name, props })
const filter = (...values: string[]): PropType => ({ kind: 'enum', name: 'Filter', values })
const address = (...properties: Prop[]): PropType => ({ kind: 'object', name: 'Address', properties })

const base = contract(surface('Points', required('userId'), optional('filter', filter('lastMonth', 'all'))))
const only = (changes: Change[]) => changes.map(({ kind, impact, surface, path }) => ({ kind, impact, surface, path }))

describe('contract diff: the rows of the versioning table', () => {
  test('no change: nothing to report (internal only)', () => {
    expect(diffContracts(base, structuredClone(base))).toEqual([])
  })

  test('a new surface is additive', () => {
    const changes = diffContracts(base, contract(surface('Cart'), ...base.surfaces))
    expect(only(changes)).toEqual([{ kind: 'surface-added', impact: 'additive', surface: 'Cart', path: undefined }])
    expect(changes[0]!.source).toBe('map')
  })

  test('a new optional prop at the end is additive', () => {
    const changes = diffContracts(base, contract(surface('Points', ...base.surfaces[0]!.props, optional('limit', number))))
    expect(only(changes)).toEqual([{ kind: 'prop-added-optional', impact: 'additive', surface: 'Points', path: 'limit' }])
    expect(changes[0]!.source).toBe('map')
  })

  test('a new required prop breaks', () => {
    const changes = diffContracts(base, contract(surface('Points', ...base.surfaces[0]!.props, required('token'))))
    expect(only(changes)).toEqual([{ kind: 'prop-added-required', impact: 'breaking', surface: 'Points', path: 'token' }])
  })

  test('a prop type change breaks', () => {
    const changes = diffContracts(base, contract(surface('Points', required('userId', number), base.surfaces[0]!.props[1]!)))
    expect(only(changes)).toEqual([{ kind: 'prop-type-changed', impact: 'breaking', surface: 'Points', path: 'userId' }])
    expect(changes[0]!.detail).toContain('string → number')
  })

  test('a removed surface breaks; a renamed surface is a removal and an addition', () => {
    expect(only(diffContracts(base, contract()))).toEqual([{ kind: 'surface-removed', impact: 'breaking', surface: 'Points', path: undefined }])
    const renamed = diffContracts(base, contract({ ...base.surfaces[0]!, name: 'PointsHistory' }))
    expect(renamed.map((change) => change.kind)).toEqual(['surface-removed', 'surface-added'])
  })
})

describe('contract diff: cases the versioning table does not list', () => {
  test('a removed prop breaks (decision)', () => {
    const changes = diffContracts(base, contract(surface('Points', required('userId'))))
    expect(only(changes)).toEqual([{ kind: 'prop-removed', impact: 'breaking', surface: 'Points', path: 'filter' }])
    expect(changes[0]!.source).toBe('decision')
  })

  test('an optional prop made required breaks', () => {
    const changes = diffContracts(base, contract(surface('Points', required('userId'), required('filter', filter('lastMonth', 'all')))))
    expect(only(changes)).toEqual([{ kind: 'prop-made-required', impact: 'breaking', surface: 'Points', path: 'filter' }])
  })

  test('a required surface prop made optional is additive (a parameter gains a default)', () => {
    const changes = diffContracts(base, contract(surface('Points', optional('userId'), base.surfaces[0]!.props[1]!)))
    expect(only(changes)).toEqual([{ kind: 'prop-made-optional', impact: 'additive', surface: 'Points', path: 'userId' }])
  })

  test('a required member of a nested object made optional breaks (its public property becomes optional)', () => {
    const before = contract(surface('Checkout', required('address', address(required('city')))))
    const after = contract(surface('Checkout', required('address', address(optional('city')))))
    expect(only(diffContracts(before, after))).toEqual([{ kind: 'prop-made-optional', impact: 'breaking', surface: 'Checkout', path: 'address.city' }])
  })

  test('a literal-union member added breaks (exhaustive switch and when)', () => {
    const changes = diffContracts(base, contract(surface('Points', required('userId'), optional('filter', filter('lastMonth', 'all', 'lastYear')))))
    expect(only(changes)).toEqual([{ kind: 'enum-value-added', impact: 'breaking', surface: 'Points', path: 'filter' }])
    expect(changes[0]!.detail).toContain('"lastYear"')
  })

  test('a literal-union member removed breaks', () => {
    const changes = diffContracts(base, contract(surface('Points', required('userId'), optional('filter', filter('all')))))
    expect(only(changes)).toEqual([{ kind: 'enum-value-removed', impact: 'breaking', surface: 'Points', path: 'filter' }])
  })

  test('literal-union members reordered break (allCases and entries order)', () => {
    const changes = diffContracts(base, contract(surface('Points', required('userId'), optional('filter', filter('all', 'lastMonth')))))
    expect(only(changes)).toEqual([{ kind: 'enum-values-reordered', impact: 'breaking', surface: 'Points', path: 'filter' }])
  })

  test('props reordered break (positional calls)', () => {
    const changes = diffContracts(base, contract(surface('Points', base.surfaces[0]!.props[1]!, required('userId'))))
    expect(only(changes)).toEqual([{ kind: 'props-reordered', impact: 'breaking', surface: 'Points', path: undefined }])
    expect(changes[0]!.detail).toContain('userId, filter → filter, userId')
  })

  test('an optional prop inserted before an existing prop breaks (positional Kotlin calls)', () => {
    const changes = diffContracts(base, contract(surface('Points', required('userId'), optional('limit', number), base.surfaces[0]!.props[1]!)))
    expect(only(changes)).toEqual([{ kind: 'prop-inserted-optional', impact: 'breaking', surface: 'Points', path: 'limit' }])
  })

  test('a renamed named type breaks (the Swift and Kotlin type name changes)', () => {
    const changes = diffContracts(base, contract(surface('Points', required('userId'), optional('filter', { kind: 'enum', name: 'Range', values: ['lastMonth', 'all'] }))))
    expect(only(changes)).toEqual([{ kind: 'type-renamed', impact: 'breaking', surface: 'Points', path: 'filter' }])
  })

  test('nested objects and array elements are compared with the same rules', () => {
    const before = contract(surface('Checkout', required('address', address(required('city'))), required('tags', { kind: 'array', element: string })))
    const after = contract(
      surface('Checkout', required('address', address(required('city'), optional('zip'), required('country'))), required('tags', { kind: 'array', element: number })),
    )
    expect(only(diffContracts(before, after))).toEqual([
      { kind: 'prop-added-optional', impact: 'additive', surface: 'Checkout', path: 'address.zip' },
      { kind: 'prop-added-required', impact: 'breaking', surface: 'Checkout', path: 'address.country' },
      { kind: 'prop-type-changed', impact: 'breaking', surface: 'Checkout', path: 'tags[]' },
    ])
  })

  test('every change is reported at once, surfaces in name order', () => {
    const changes = diffContracts(
      contract(surface('A', required('x')), surface('B')),
      contract(surface('A', required('x', number)), surface('C')),
    )
    expect(changes.map((change) => `${change.kind}:${change.surface}`)).toEqual(['prop-type-changed:A', 'surface-removed:B', 'surface-added:C'])
  })
})

describe('packaging diff (artifact identity and minimums)', () => {
  const previous = { name: 'HostUI', ios: { minimum: '16.0' }, android: { minSdk: 26, coordinate: 'dev.example:host-react:0.1.0' } }

  test('same identity and minimums: no change; a lowered minimum is not a break', () => {
    expect(diffPackaging(previous, { name: 'HostUI', ios: { minimum: '15.0' }, android: { minSdk: 26, group: 'dev.example', artifact: 'host-react' } })).toEqual([])
  })

  test('a renamed artifact, a moved Maven coordinate and a raised minimum break', () => {
    const changes = diffPackaging(previous, { name: 'ShopReact', ios: { minimum: '17.0' }, android: { minSdk: 28, group: 'dev.example', artifact: 'shop-react' } })
    expect(changes.map((change) => [change.kind, change.impact])).toEqual([
      ['artifact-renamed', 'breaking'],
      ['ios-minimum-raised', 'breaking'],
      ['android-coordinate-changed', 'breaking'],
      ['android-min-sdk-raised', 'breaking'],
    ])
  })

  test('a platform in the previous manifest and missing now breaks the apps of that platform; a new one does not', () => {
    const withoutAndroid = diffPackaging(previous, { name: 'HostUI', ios: { minimum: '16.0' } })
    expect(withoutAndroid.map((change) => [change.kind, change.impact])).toEqual([['platform-removed', 'breaking']])
    expect(withoutAndroid[0]!.detail).toContain('android')
    const withoutIOS = diffPackaging(previous, { name: 'HostUI', android: { minSdk: 26, group: 'dev.example', artifact: 'host-react' } })
    expect(withoutIOS.map((change) => [change.kind, change.impact])).toEqual([['platform-removed', 'breaking']])
    expect(diffPackaging({ name: 'HostUI', ios: { minimum: '16.0' } }, { name: 'HostUI', ios: { minimum: '16.0' }, android: { minSdk: 26, group: 'dev.example', artifact: 'host-react' } })).toEqual([])
  })
})
