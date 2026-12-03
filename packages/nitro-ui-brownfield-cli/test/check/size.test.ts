import { describe, expect, test } from 'bun:test'
import type { AndroidAbiSizes, IOSSliceSizes, Manifest } from '../../src/manifest'
import { compareSizes, parseThreshold } from '../../src/check/size'
import { CONTRACT_SCHEMA } from '../../src/contract'

const slice = (binary: number): IOSSliceSizes => ({ binary, frameworkObject: 4_000_000, frameworkCode: 1_000_000, facadeCode: 100_000, bytecode: 15_000, interface: 30_000 })
const abi = (runtimeLibrary: number): AndroidAbiSizes => ({ runtimeLibrary, frameworkObject: 3_000_000, frameworkCode: 1_000_000, bytecode: 15_000, libraries: 9_000_000 })

function manifest(sizes: { ios?: Record<string, ReturnType<typeof slice>>; aar?: number; abis?: Record<string, ReturnType<typeof abi>> }, extra: Partial<Manifest> = {}): Manifest {
  const platforms: Manifest['platforms'] = {}
  if (sizes.ios !== undefined) platforms.ios = { minimum: '16.0', module: 'ShopReact', swiftPackage: 'ios/ShopReact', slices: sizes.ios }
  if (sizes.aar !== undefined) platforms.android = { minSdk: 26, coordinate: 'dev.example:shop-react:1.0.0', package: 'dev.example.shopreact', repository: 'android/maven', aar: sizes.aar, facadeClasses: 20_000, abis: sizes.abis ?? {} }
  return {
    schema: 'nuib.manifest/6',
    artifact: { name: 'ShopReact', version: '1.0.0', variant: 'release' },
    nitroUIVersion: '0.3.0',
    hashes: { contract: 'c' },
    contract: { schema: CONTRACT_SCHEMA, surfaces: [], channels: [] },
    nativeModules: [],
    platforms,
    toolchain: {},
    ...extra,
  }
}

describe('size threshold', () => {
  test('bytes, KB, MB (1024-based) and percent', () => {
    expect(parseThreshold('2048')).toEqual({ bytes: 2048 })
    expect(parseThreshold('500KB')).toEqual({ bytes: 512_000 })
    expect(parseThreshold('2MB')).toEqual({ bytes: 2 * 1024 * 1024 })
    expect(parseThreshold('5%')).toEqual({ percent: 5 })
    expect(() => parseThreshold('lots')).toThrow(/--max-size-increase/)
  })
})

describe('size comparison', () => {
  const previous = manifest({ ios: { 'ios-arm64': slice(10_000_000) }, aar: 20_000_000, abis: { 'arm64-v8a': abi(8_000_000) } })

  test('per slice and per ABI, every layer, with the difference', () => {
    const current = manifest({ ios: { 'ios-arm64': slice(10_600_000) }, aar: 20_100_000, abis: { 'arm64-v8a': abi(8_000_000) } })
    const result = compareSizes(previous, current, 'c')
    expect(result.status).toBe('ok')
    expect(result.entries.find((entry) => entry.unit === 'ios-arm64' && entry.layer === 'binary')).toMatchObject({ platform: 'ios', previous: 10_000_000, current: 10_600_000, delta: 600_000, shipped: true })
    expect(result.entries.find((entry) => entry.unit === 'aar')).toMatchObject({ platform: 'android', delta: 100_000, shipped: true })
    expect(result.entries.filter((entry) => entry.unit === 'arm64-v8a').map((entry) => entry.layer)).toEqual(['runtimeLibrary', 'frameworkObject', 'frameworkCode', 'bytecode', 'libraries'])
  })

  test('--max-size-increase fails when a shipped figure grows by more than the threshold', () => {
    const current = manifest({ ios: { 'ios-arm64': slice(10_600_000) }, aar: 20_100_000, abis: { 'arm64-v8a': abi(8_000_000) } })
    const result = compareSizes(previous, current, 'c', parseThreshold('500KB'))
    expect(result.status).toBe('failed')
    expect(result.entries.filter((entry) => entry.exceeds).map((entry) => `${entry.unit}.${entry.layer}`)).toEqual(['ios-arm64.binary'])
    expect(compareSizes(previous, current, 'c', parseThreshold('10%')).status).toBe('ok')
    expect(compareSizes(previous, current, 'c', parseThreshold('5%')).status).toBe('failed')
  })

  test('a slice or ABI on one side only is reported as added or removed, not checked against the threshold', () => {
    const current = manifest({ ios: { 'ios-arm64': slice(10_000_000), 'ios-arm64-simulator': slice(12_000_000) }, aar: 20_000_000, abis: {} })
    const result = compareSizes(previous, current, 'c', parseThreshold('1KB'))
    expect(result.status).toBe('ok')
    expect(result.entries.find((entry) => entry.unit === 'ios-arm64-simulator' && entry.layer === 'binary')).toMatchObject({ previous: undefined, current: 12_000_000, change: 'added' })
    expect(result.entries.find((entry) => entry.unit === 'arm64-v8a' && entry.layer === 'runtimeLibrary')).toMatchObject({ previous: 8_000_000, current: undefined, change: 'removed' })
  })

  test('no current packaged manifest: size not checked, and it says so', () => {
    const result = compareSizes(previous, undefined, 'c', parseThreshold('1KB'))
    expect(result.status).toBe('skipped')
    expect(result.notes.join('\n')).toContain('no packaged manifest')
  })

  test('a platform without sizes on either side is noted, not compared', () => {
    const result = compareSizes(manifest({ aar: 1, abis: {} }), manifest({ ios: { 'ios-arm64': slice(1) }, aar: 1, abis: {} }), 'c')
    expect(result.notes.join('\n')).toContain('ios: the previous manifest has no sizes')
  })

  test('another variant or artifact is not compared; a stale manifest is compared with a warning', () => {
    const dev = manifest({ aar: 1, abis: {} }, { artifact: { name: 'ShopReact', version: '1.0.0', variant: 'dev' } })
    expect(compareSizes(manifest({ aar: 1, abis: {} }), dev, 'c').status).toBe('skipped')
    const other = manifest({ aar: 1, abis: {} }, { artifact: { name: 'Other', version: '1.0.0', variant: 'release' } })
    expect(compareSizes(manifest({ aar: 1, abis: {} }), other, 'c').status).toBe('skipped')
    const stale = compareSizes(manifest({ aar: 1, abis: {} }), manifest({ aar: 2, abis: {} }), 'different')
    expect(stale.status).toBe('ok')
    expect(stale.notes.join('\n')).toContain('stale')
  })
})
