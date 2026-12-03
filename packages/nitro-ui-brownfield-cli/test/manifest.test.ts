import { describe, expect, test } from 'bun:test'
import { CONTRACT_SCHEMA, type Contract, contractHash } from '../src/contract'
import { buildManifest, type ManifestInput, MANIFEST_SCHEMA } from '../src/manifest'

const contract: Contract = {
  schema: CONTRACT_SCHEMA,
  surfaces: [
    { name: 'Cart', props: [{ name: 'label', optional: false, type: { kind: 'string' } }] },
    { name: 'Profile', props: [{ name: 'filter', optional: true, type: { kind: 'enum', name: 'Filter', values: ['lastMonth', 'all'] } }] },
  ],
  channels: [],
}

const input: ManifestInput = {
  config: { name: 'ShopReact', version: '1.2.3', ios: { minimum: '16.0' }, android: { minSdk: 26, group: 'dev.example', artifact: 'shop-react' }, modules: [] },
  variant: 'release',
  nitroUIVersion: '0.0.1-alpha.17',
  contract,
  nativeModules: [{ name: 'NitroBrownfieldCore', package: 'nitro-ui-brownfield', version: '0.0.1-alpha.17' }],
  toolchain: { bun: '1.4.5', xcode: 'Xcode 27.0', swift: '6.4.2' },
  ios: {
    engine: 'e'.repeat(64),
    framework: 'f'.repeat(64),
    facade: 'a'.repeat(64),
    module: 'ShopReact',
    swiftPackage: 'ios/ShopReact',
    slices: { 'ios-arm64-simulator': { binary: 15294448, frameworkObject: 4000000, frameworkCode: 1200000, facadeCode: 90000, bytecode: 15232, interface: 30000 } },
  },
}

describe('manifest', () => {
  test('carries the artifact, the hashes, versions, the contract with its props schema, sizes, modules, minimums and toolchain', () => {
    const manifest = buildManifest(input)
    expect(manifest).toEqual({
      schema: MANIFEST_SCHEMA,
      artifact: { name: 'ShopReact', version: '1.2.3', variant: 'release' },
      nitroUIVersion: '0.0.1-alpha.17',
      hashes: {
        contract: contractHash(input.contract),
        ios: { engine: 'e'.repeat(64), framework: 'f'.repeat(64), facade: 'a'.repeat(64) },
      },
      contract,
      nativeModules: [{ name: 'NitroBrownfieldCore', package: 'nitro-ui-brownfield', version: '0.0.1-alpha.17' }],
      platforms: {
        ios: {
          minimum: '16.0',
          module: 'ShopReact',
          swiftPackage: 'ios/ShopReact',
          slices: { 'ios-arm64-simulator': { binary: 15294448, frameworkObject: 4000000, frameworkCode: 1200000, facadeCode: 90000, bytecode: 15232, interface: 30000 } },
        },
      },
      toolchain: { bun: '1.4.5', xcode: 'Xcode 27.0', swift: '6.4.2' },
    })
    expect(MANIFEST_SCHEMA).toBe('nuib.manifest/6')
  })

  test('lists the Android platform with its coordinate when it was packaged', () => {
    const manifest = buildManifest({
      ...input,
      ios: undefined,
      android: { engine: '1'.repeat(64), framework: '2'.repeat(64), facade: '3'.repeat(64), package: 'dev.example.shopreact', repository: 'android/maven', aar: 6634166, facadeClasses: 18000, abis: { 'arm64-v8a': { runtimeLibrary: 12529960, frameworkObject: 4100000, frameworkCode: 1300000, bytecode: 14840, libraries: 5306408 } } },
    })
    expect(manifest.hashes).toEqual({ contract: contractHash(input.contract), android: { engine: '1'.repeat(64), framework: '2'.repeat(64), facade: '3'.repeat(64) } })
    expect(manifest.platforms).toEqual({
      android: {
        minSdk: 26,
        coordinate: 'dev.example:shop-react:1.2.3',
        package: 'dev.example.shopreact',
        repository: 'android/maven',
        aar: 6634166,
        facadeClasses: 18000,
        abis: { 'arm64-v8a': { runtimeLibrary: 12529960, frameworkObject: 4100000, frameworkCode: 1300000, bytecode: 14840, libraries: 5306408 } },
      },
    })
  })

  test('schema 4: the symbols of each platform and the facade classes are recorded when packaged', () => {
    const symbols = {
      slices: { 'ios-arm64': { uuid: '0A1B2C3D-0000-0000-0000-000000000001', dsym: 'symbols/ios/ios-arm64/ShopReact.framework.dSYM' } },
      sourceMap: { status: 'written' as const, path: 'symbols/ios/main.hbc.map', bundle: 'symbols/ios/main.js', bytecodeSha256: 'b'.repeat(64) },
    }
    const androidSymbols = {
      abis: { 'arm64-v8a': { 'libNitroUIRuntime.so': { buildId: 'abcd', path: 'symbols/android/arm64-v8a/libNitroUIRuntime.so', debugInfo: true } } },
      sourceMap: { status: 'unavailable' as const, reason: 'test' },
    }
    const manifest = buildManifest({
      ...input,
      ios: { ...input.ios!, symbols },
      android: { engine: '1'.repeat(64), framework: '2'.repeat(64), facade: '3'.repeat(64), package: 'p', repository: 'android/maven', aar: 1, facadeClasses: 4096, abis: {}, symbols: androidSymbols },
    })
    expect(manifest.platforms.ios?.symbols).toEqual(symbols)
    expect(manifest.platforms.android?.symbols).toEqual(androidSymbols)
    expect(manifest.platforms.android?.facadeClasses).toBe(4096)
  })

  test('refuses a manifest with no platform', () => {
    expect(() => buildManifest({ ...input, ios: undefined })).toThrow('A manifest needs at least one packaged platform.')
  })
})
