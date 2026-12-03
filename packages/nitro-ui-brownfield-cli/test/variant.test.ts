import { describe, expect, test } from 'bun:test'
import { parsePackageArguments } from '../src/commands/package'
import { CONTRACT_SCHEMA } from '../src/contract'
import { engineHash } from '../src/hash'
import { iosEngineSettings } from '../src/ios'
import { buildManifest, MANIFEST_SCHEMA } from '../src/manifest'
import { androidEngineSettings } from '../src/android'
import { checkVariantPlatforms, defaultOutDirectory, iosBuildSettings } from '../src/variant'

describe('nuib package --variant', () => {
  test('defaults to release and reads dev', () => {
    expect((parsePackageArguments([], '/app') as { variant: string }).variant).toBe('release')
    expect((parsePackageArguments(['--variant', 'dev'], '/app') as { variant: string }).variant).toBe('dev')
    expect((parsePackageArguments(['--variant', 'release'], '/app') as { variant: string }).variant).toBe('release')
  })

  test('refuses an unknown variant', () => {
    expect(() => parsePackageArguments(['--variant', 'debug'], '/app')).toThrow('--variant must be release or dev, got "debug"')
  })

  test('the dev variant gets its own default output, so it never replaces the release package an app links', () => {
    expect(defaultOutDirectory('/app', 'release')).toBe('/app/.nuib/out')
    expect(defaultOutDirectory('/app', 'dev')).toBe('/app/.nuib/out-dev')
  })

  test('both platforms have both variants', () => {
    expect(() => checkVariantPlatforms('dev', ['ios', 'android'])).not.toThrow()
    expect(() => checkVariantPlatforms('release', ['android'])).not.toThrow()
  })

  test('the Android engine key differs between the variants', async () => {
    const toolchain = { ndk: '29.0.14206865', agp: '8.13.2', kotlin: '2.2.0', gradle: '9.0', java: 'openjdk 21' }
    expect(androidEngineSettings(['arm64-v8a'], 'dev', toolchain).variant).toBe('dev')
    const key = async (variant: 'release' | 'dev') =>
      (await engineHash({ platform: 'android', roots: [], files: [], settings: androidEngineSettings(['arm64-v8a'], variant, toolchain), normalize: [] })).hash
    expect(await key('dev')).not.toBe(await key('release'))
  })

  test('only the dev variant compiles the development code (DEBUG) into an optimized build', () => {
    expect(iosBuildSettings('release')).toEqual([])
    expect(iosBuildSettings('dev')).toEqual(['SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) DEBUG'])
  })

  test('the engine key differs between the variants', async () => {
    const toolchain = { xcode: 'Xcode 27.2', swift: '6.4.2' }
    const settings = (variant: 'release' | 'dev') => iosEngineSettings({ minimum: '16.0', module: 'ShopReact', exportList: true, variant, toolchain })
    expect(settings('dev').variant).toBe('dev')
    expect(settings('release').variant).toBe('release')
    const key = async (variant: 'release' | 'dev') =>
      (await engineHash({ platform: 'ios', roots: [], files: [], settings: settings(variant), normalize: [] })).hash
    expect(await key('dev')).not.toBe(await key('release'))
  })

  test('the manifest records the variant', () => {
    const manifest = buildManifest({
      config: { name: 'ShopReact', version: '1.0.0', ios: { minimum: '16.0' }, modules: [] },
      variant: 'dev',
      nitroUIVersion: '0.0.1-alpha.17',
      contract: { schema: CONTRACT_SCHEMA, surfaces: [], channels: [] },
      nativeModules: [],
      toolchain: {},
      ios: { engine: 'e', framework: 'f', facade: 'a', module: 'ShopReact', swiftPackage: 'ios/ShopReact', slices: {} },
    })
    expect(MANIFEST_SCHEMA).toBe('nuib.manifest/6')
    expect(manifest.schema).toBe('nuib.manifest/6')
    expect(manifest.artifact).toEqual({ name: 'ShopReact', version: '1.0.0', variant: 'dev' })
  })
})
