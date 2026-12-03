import { describe, expect, test } from 'bun:test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_PREVIOUS_SOURCES, fileSource, findPrevious } from '../../src/check/manifest'
import { MANIFEST_SCHEMA, ManifestError, ManifestSchemaError, parseManifest, READABLE_SCHEMAS } from '../../src/manifest'
import { CONTRACT_SCHEMA, type Contract } from '../../src/contract'

const contract: Contract = { schema: CONTRACT_SCHEMA, surfaces: [{ name: 'Cart', props: [] }], channels: [] }
/** A complete format 6 manifest with both platforms, as nuib package writes it. */
const manifest = (schema = MANIFEST_SCHEMA): Record<string, any> => structuredClone({
  schema,
  artifact: { name: 'ShopReact', version: '1.2.3', variant: 'release' },
  nitroUIVersion: '0.0.1-alpha.17',
  hashes: { contract: 'not checked', ios: { engine: 'e', framework: 'f', facade: 'a' }, android: { engine: 'e', framework: 'f', facade: 'a' } },
  contract,
  nativeModules: [],
  platforms: {
    ios: {
      minimum: '16.0',
      module: 'ShopReact',
      swiftPackage: 'ios/ShopReact',
      slices: { 'ios-arm64': { binary: 10, frameworkObject: 20, frameworkCode: 3, facadeCode: 1, bytecode: 2, interface: 1 } },
    },
    android: {
      minSdk: 26,
      coordinate: 'dev.example:shop-react:1.2.3',
      package: 'dev.example.shopreact',
      repository: 'android/maven',
      aar: 6,
      facadeClasses: 2,
      abis: { 'arm64-v8a': { runtimeLibrary: 12, frameworkObject: 40, frameworkCode: 3, bytecode: 2, libraries: 5 } },
    },
  },
  toolchain: {},
})

/** A copy of the manifest without the field at `path` (dot-separated). */
function without(path: string): Record<string, any> {
  const copy = manifest()
  const keys = path.split('.')
  let node = copy
  for (const key of keys.slice(0, -1)) node = node[key]
  delete node[keys.at(-1)!]
  return copy
}

/** Every field format 6 always writes, by the path the refusal names. */
const REQUIRED = [
  'artifact.name',
  'artifact.version',
  'artifact.variant',
  'nitroUIVersion',
  'hashes.contract',
  'contract.surfaces',
  'nativeModules',
  'toolchain',
  'hashes.ios.engine',
  'hashes.ios.framework',
  'hashes.ios.facade',
  'platforms.ios.minimum',
  'platforms.ios.module',
  'platforms.ios.swiftPackage',
  'platforms.ios.slices',
  'platforms.ios.slices.ios-arm64.binary',
  'platforms.ios.slices.ios-arm64.frameworkObject',
  'platforms.ios.slices.ios-arm64.frameworkCode',
  'platforms.ios.slices.ios-arm64.facadeCode',
  'platforms.ios.slices.ios-arm64.bytecode',
  'platforms.ios.slices.ios-arm64.interface',
  'hashes.android.engine',
  'hashes.android.framework',
  'hashes.android.facade',
  'platforms.android.minSdk',
  'platforms.android.coordinate',
  'platforms.android.package',
  'platforms.android.repository',
  'platforms.android.aar',
  'platforms.android.facadeClasses',
  'platforms.android.abis',
  'platforms.android.abis.arm64-v8a.runtimeLibrary',
  'platforms.android.abis.arm64-v8a.frameworkObject',
  'platforms.android.abis.arm64-v8a.frameworkCode',
  'platforms.android.abis.arm64-v8a.bytecode',
  'platforms.android.abis.arm64-v8a.libraries',
]
const config = { name: 'ShopReact', version: '1.3.0', modules: [] }
const rejection = (schema: string) => `m.json: unsupported manifest schema ${schema}; this nuib reads nuib.manifest/6 only. Package again with this version of nuib: nuib package`

describe('reading a manifest', () => {
  test('format 6 is read; the contract hash is not re-checked (hand-made manifests are allowed)', () => {
    expect(MANIFEST_SCHEMA).toBe('nuib.manifest/6')
    expect(READABLE_SCHEMAS).toEqual(['nuib.manifest/6'])
    expect(parseManifest(manifest(), 'm.json').contract).toEqual(contract)
    expect(parseManifest(manifest(), 'm.json').nitroUIVersion).toBe('0.0.1-alpha.17')
  })

  test('a manifest in another format (other.manifest/1) is refused with the file, both schemas and the command to package again', () => {
    const old = { ...manifest('other.manifest/1'), toolchain: { other: '0.0.1' } }
    expect(() => parseManifest(old, 'm.json')).toThrow(ManifestSchemaError)
    expect(() => parseManifest(old, 'm.json')).toThrow(rejection('other.manifest/1'))
  })

  test('an unknown or missing schema, or a missing field, is refused', () => {
    expect(() => parseManifest({ ...manifest('other/1') }, 'm.json')).toThrow(rejection('other/1'))
    const { schema: _, ...unversioned } = manifest()
    expect(() => parseManifest(unversioned, 'm.json')).toThrow(rejection('no schema'))
    expect(() => parseManifest({ ...manifest(), artifact: { name: 'ShopReact' } }, 'm.json')).toThrow(/artifact\.version/)
  })

  test('a complete format 6 manifest is read as written', () => {
    expect(parseManifest(manifest(), 'm.json')).toEqual(manifest() as any)
  })

  for (const field of REQUIRED) {
    test(`a format 6 manifest without ${field} is refused, naming that field`, () => {
      expect(() => parseManifest(without(field), 'm.json')).toThrow(new ManifestError(`m.json: ${field} is missing`))
    })
  }

  test('a field of the wrong type is refused like a missing one', () => {
    const wrong = manifest()
    wrong.platforms.ios.module = 7
    expect(() => parseManifest(wrong, 'm.json')).toThrow(new ManifestError('m.json: platforms.ios.module is missing'))
  })

  test('a platform without its hashes is refused; the optional fields (files, symbols) may be absent', () => {
    const noHashes = manifest()
    delete noHashes.hashes.android
    expect(() => parseManifest(noHashes, 'm.json')).toThrow(new ManifestError('m.json: hashes.android is missing'))
    const ios = manifest()
    delete ios.platforms.android
    delete ios.hashes.android
    expect(parseManifest(ios, 'm.json').platforms.android).toBeUndefined()
  })

  test('a manifest without any platform is refused: nuib package always packages at least one', () => {
    expect(() => parseManifest({ ...manifest(), platforms: {} }, 'm.json')).toThrow(new ManifestError('m.json: platforms names no platform (ios or android)'))
  })
})

describe('the previous manifest', () => {
  test('--against reads the given file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'nuib-check-'))
    await writeFile(join(directory, 'manifest.json'), JSON.stringify(manifest()))
    const found = await findPrevious([fileSource(join(directory, 'manifest.json'))], directory, config)
    expect(found?.manifest.artifact.version).toBe('1.2.3')
    expect(found?.source).toBe(`file ${join(directory, 'manifest.json')}`)
  })

  test('--against a missing file is an error, not "no previous manifest"', async () => {
    await expect(findPrevious([fileSource('/nonexistent/manifest.json')], '/', config)).rejects.toThrow(/cannot be read/)
  })

  test('a default source can be plugged in; the first that finds one wins; none found is undefined', async () => {
    expect(DEFAULT_PREVIOUS_SOURCES).toEqual([])
    expect(await findPrevious([], '/', config)).toBeUndefined()
    const registry = { describe: 'registry', find: async () => ({ manifest: parseManifest(manifest(), 'r'), location: 'registry ShopReact 1.2.3' }) }
    const empty = { describe: 'empty', find: async () => undefined }
    expect((await findPrevious([empty, registry], '/', config))?.source).toBe('registry ShopReact 1.2.3')
  })
})
