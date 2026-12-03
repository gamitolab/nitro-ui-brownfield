import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type CheckOptions, runCheck } from '../../src/commands/check'
import { parsePublishArguments, publishCommand } from '../../src/commands/publish'
import { readContract } from '../../src/contract-reader'
import { buildManifest, type Manifest } from '../../src/manifest'
import { hashArtifacts } from '../../src/packaged'
import { run } from '../../src/process'
import { readIndex } from '../../src/publish/registry'

const cli = join(import.meta.dir, '../../src/cli.ts')
function nuib(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, cli, ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
  return { code: result.exitCode, stderr: result.stderr.toString(), stdout: result.stdout.toString() }
}
import { contractProject } from '../fixture'

const ok = async () => ({ status: 'skipped' as const, errors: [], note: 'not run in tests' })
const check = (options: CheckOptions) => runCheck(options, { typeCheck: ok, sources: [], nitroUIVersion: '0.0.1-alpha.17' })
const quiet = { check, log: () => {}, now: () => new Date('2026-11-28T12:00:00Z') }

const PROFILE = `import { registerSurface } from 'nitro-ui-brownfield'
function Profile(props: PROPS): unknown { return props }
registerSurface('Profile', Profile)
`

/** A React project whose contract is one surface with the given props, configured for both platforms and a registry. */
async function project(props: string, version: string): Promise<{ project: string; registry: string }> {
  const directory = await contractProject({ 'src/surfaces.ts': PROFILE.replace('PROPS', props) })
  const registry = join(await mkdtemp(join(tmpdir(), 'nuib-published-')), 'registry')
  await configure(directory, version, registry)
  return { project: directory, registry }
}

async function configure(directory: string, version: string, registry: string) {
  const brownfield = { name: 'ShopReact', version, ios: { minimum: '16.0' }, android: { minSdk: 26, group: 'dev.example', artifact: 'shop-react' }, registry }
  await writeFile(join(directory, 'package.json'), JSON.stringify({ name: 'app', brownfield }))
}

const plist = (variant: string | undefined) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleName</key><string>ShopReact</string>${variant === undefined ? '' : `<key>NitroUIBrownfieldVariant</key><string>${variant}</string>`}</dict></plist>\n`

/** A stand-in AAR: a real zip holding a classes.jar and the variant asset (none when `variant` is undefined). */
async function fakeAar(path: string, variant: string | undefined) {
  const scratch = await mkdtemp(join(tmpdir(), 'nuib-aar-'))
  await writeFile(join(scratch, 'classes.jar'), 'classes')
  if (variant !== undefined) {
    await mkdir(join(scratch, 'assets/nitro-ui-brownfield'), { recursive: true })
    await writeFile(join(scratch, 'assets/nitro-ui-brownfield/variant'), variant)
  }
  await mkdir(join(path, '..'), { recursive: true })
  await run(['sh', '-c', 'cd "$1" && zip -qr "$2" .', 'sh', scratch, path])
}

/**
 * What nuib package would write, with stand-in binaries: the manifest, the XCFramework (an Info.plist with NitroUIBrownfieldVariant per
 * slice), the Maven files (a real zip with the variant asset), the symbols, and the files' SHA-256 in the manifest.
 */
async function fakePackage(directory: string, version: string, options: { variant?: 'release' | 'dev'; binary?: number; otherFormat?: boolean; noFiles?: boolean } = {}) {
  const out = join(directory, '.nuib/out')
  await rm(out, { recursive: true, force: true })
  const contract = await readContract(directory)
  const config = { name: 'ShopReact', version, ios: { minimum: '16.0' }, android: { minSdk: 26, group: 'dev.example', artifact: 'shop-react' }, modules: [] }
  const manifest = buildManifest({
    config,
    variant: options.variant ?? 'release',
    nitroUIVersion: '0.0.1-alpha.17',
    contract,
    nativeModules: [],
    toolchain: {},
    ios: {
      engine: 'e'.repeat(64),
      framework: 'f'.repeat(64),
      facade: 'a'.repeat(64),
      module: 'ShopReact',
      swiftPackage: 'ios/ShopReact',
      slices: { 'ios-arm64': { binary: options.binary ?? 10_000_000, binaryUnstripped: 15_000_000, frameworkObject: 20_000_000, frameworkCode: 3_000_000, facadeCode: 150_000, bytecode: 15_000, interface: 15_000 } },
      symbols: {
        slices: { 'ios-arm64': { uuid: '826A491D-0656-37F9-9F4A-266784294360', dsym: 'symbols/ios/ios-arm64/ShopReact.framework.dSYM' } },
        sourceMap: { status: 'written', path: 'symbols/ios/main.hbc.map', bundle: 'symbols/ios/main.js', bytecodeSha256: 'b'.repeat(64) },
      },
    },
    android: {
      engine: '1'.repeat(64),
      framework: '2'.repeat(64),
      facade: '3'.repeat(64),
      package: 'dev.example.shopreact',
      repository: 'android/maven',
      aar: 6_000_000,
      facadeClasses: 20_000,
      abis: { 'arm64-v8a': { runtimeLibrary: 12_000_000, runtimeLibraryUnstripped: 130_000_000, frameworkObject: 40_000_000, frameworkCode: 3_000_000, bytecode: 15_000, libraries: 5_000_000 } },
    },
  })
  const variant = options.variant ?? 'release'
  const files: Record<string, string> = {
    'ios/ShopReact/Package.swift': '// package',
    'ios/ShopReact/ShopReact.xcframework/Info.plist': '<plist/>',
    'ios/ShopReact/ShopReact.xcframework/ios-arm64/ShopReact.framework/ShopReact': 'binary',
    'ios/ShopReact/ShopReact.xcframework/ios-arm64/ShopReact.framework/Info.plist': plist(variant),
    [`android/maven/dev/example/shop-react/${version}/shop-react-${version}.pom`]: '<project/>',
    'symbols/ios/ios-arm64/ShopReact.framework.dSYM/Contents/Resources/DWARF/ShopReact': 'dwarf',
    'symbols/ios/main.hbc.map': '{"version":3}',
    'symbols/android/arm64-v8a/libNitroUIRuntime.so': 'elf',
  }
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(out, path, '..'), { recursive: true })
    await writeFile(join(out, path), text)
  }
  await fakeAar(join(out, `android/maven/dev/example/shop-react/${version}/shop-react-${version}.aar`), variant)
  if (options.noFiles !== true) manifest.files = await hashArtifacts(out, 'ShopReact', version, manifest.platforms)
  await writeFile(join(out, 'manifest.json'), JSON.stringify(options.otherFormat === true ? asOtherFormat(manifest) : manifest))
  return out
}

/** The same manifest under a schema id this nuib does not read; the refusal reads the id only. */
function asOtherFormat(manifest: Manifest): Record<string, unknown> {
  return { ...manifest, schema: 'other.manifest/1', toolchain: { other: '0.0.1' } }
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('published')
}

describe('nuib publish arguments', () => {
  test('defaults and options', () => {
    expect(parsePublishArguments([], '/app')).toEqual({ project: '/app', force: false })
    expect(parsePublishArguments(['--registry', 'reg', '--force', '--out', 'o', '--project', 'p'], '/app')).toEqual({ project: '/app/p', registry: '/app/reg', out: '/app/o', force: true })
    expect(parsePublishArguments(['-h'], '/app')).toBe('help')
    expect(() => parsePublishArguments(['--registry'], '/app')).toThrow('--registry needs a value')
    expect(() => parsePublishArguments(['--remote', 'x'], '/app')).toThrow('Unknown option "--remote". Run nuib publish --help.')
  })
})

describe('nuib publish: registry layout', () => {
  test('one version: manifest, SwiftPM zip with its checksum and package, Maven layout, symbols, size report, index', async () => {
    const { project: directory, registry } = await project('{ userName: string }', '1.0.0')
    await fakePackage(directory, '1.0.0')
    const result = await publishCommand({ project: directory, force: false }, quiet)
    const version = join(registry, 'ShopReact/1.0.0')
    expect(result.previous).toBeUndefined()
    expect((await readdir(version)).sort()).toEqual(['manifest.json', 'size-report.json', 'size-report.txt', 'swiftpm', 'symbols'])
    expect(JSON.parse(await readFile(join(version, 'manifest.json'), 'utf8')).artifact.version).toBe('1.0.0')

    const zip = await readFile(join(version, 'swiftpm/ShopReact.xcframework.zip'))
    const checksum = createHash('sha256').update(zip).digest('hex')
    expect((await readFile(join(version, 'swiftpm/checksum.txt'), 'utf8')).trim()).toBe(checksum)
    const swiftPackage = await readFile(join(version, 'swiftpm/Package.swift'), 'utf8')
    expect(swiftPackage).toContain('targets: [.binaryTarget(name: "ShopReact", path: "ShopReact.xcframework.zip")]')
    expect(swiftPackage).toContain(`checksum: "${checksum}"`)
    expect(swiftPackage).toContain('platforms: [.iOS("16.0")]')
    expect(zip.subarray(0, 2).toString()).toBe('PK')

    const maven = join(registry, 'maven/dev/example/shop-react')
    expect((await readdir(join(maven, '1.0.0'))).sort()).toEqual(['shop-react-1.0.0.aar', 'shop-react-1.0.0.pom'])
    expect(await readFile(join(maven, 'maven-metadata.xml'), 'utf8')).toContain('<version>1.0.0</version>')

    expect(existsSync(join(version, 'symbols/ios/ios-arm64/ShopReact.framework.dSYM/Contents/Resources/DWARF/ShopReact'))).toBe(true)
    expect(existsSync(join(version, 'symbols/ios/main.hbc.map'))).toBe(true)
    expect(existsSync(join(version, 'symbols/android/arm64-v8a/libNitroUIRuntime.so'))).toBe(true)
    expect(JSON.parse(await readFile(join(version, 'size-report.json'), 'utf8')).previous).toBeNull()
    expect(await readFile(join(version, 'size-report.txt'), 'utf8')).toContain('Size report: ShopReact 1.0.0, as packaged (stripped)')

    const contractHash = result.report.contract.hash
    if (contractHash === null) throw new Error('a published version has a contract hash')
    expect(await readIndex(registry)).toEqual({
      schema: 'nuib.registry/1',
      artifacts: { ShopReact: { versions: [{ version: '1.0.0', platforms: ['ios', 'android'], contract: contractHash, published: '2026-11-28T12:00:00.000Z' }] } },
    })
    expect(await readFile(join(registry, '.gitignore'), 'utf8')).toContain('*')
    expect((await readdir(join(registry, 'ShopReact'))).filter((name) => name.startsWith('.staging'))).toEqual([])
  })

  test('a recorded link refuses the publication and nothing is written', async () => {
    const { project: directory, registry } = await project('{ userName: string }', '1.0.0')
    await fakePackage(directory, '1.0.0')
    const link = { platform: 'ios', target: '/apps/native', project: '/apps/native/App.xcodeproj', file: '/w', created: true, artifact: '/react/.nuib/out-dev/ios/ShopReact', variant: 'dev' }
    await writeFile(join(directory, '.nuib/links.json'), JSON.stringify([link]))
    expect(await refusal(publishCommand({ project: directory, force: false }, quiet))).toContain(
      'nuib publish refuses while a link is recorded in .nuib/links.json: /apps/native (ios, dev variant from /react/.nuib/out-dev/ios/ShopReact).',
    )
    expect(existsSync(join(registry, 'ShopReact/1.0.0/manifest.json'))).toBe(false)
  })

  test('no registry configured or given is a clear error', async () => {
    const { project: directory } = await project('{ userName: string }', '1.0.0')
    await writeFile(join(directory, 'package.json'), JSON.stringify({ name: 'app', brownfield: { name: 'ShopReact', version: '1.0.0', ios: { minimum: '16.0' } } }))
    expect(await refusal(publishCommand({ project: directory, force: false }, quiet))).toContain('No registry: add "registry" to the brownfield key')
  })
})

describe('nuib publish: refusals', () => {
  test('the same version twice is refused; --force replaces it and is compared with the version before', async () => {
    const { project: directory, registry } = await project('{ userName: string }', '1.0.0')
    await fakePackage(directory, '1.0.0')
    await publishCommand({ project: directory, force: false }, quiet)
    expect(await refusal(publishCommand({ project: directory, force: false }, quiet))).toContain(
      `ShopReact 1.0.0 is already published in ${registry} (2026-11-28T12:00:00.000Z, ios + android). Bump brownfield.version, or pass --force to replace it.`,
    )
    await configure(directory, '1.1.0', registry)
    await fakePackage(directory, '1.1.0')
    await publishCommand({ project: directory, force: false }, quiet)
    const later = { ...quiet, now: () => new Date('2026-11-29T08:00:00Z') }
    const forced = await publishCommand({ project: directory, force: true }, later)
    expect(forced.previous).toBe('1.0.0')
    expect((await readIndex(registry)).artifacts.ShopReact!.versions.map((entry) => [entry.version, entry.published])).toEqual([
      ['1.0.0', '2026-11-28T12:00:00.000Z'],
      ['1.1.0', '2026-11-29T08:00:00.000Z'],
    ])
  })

  test('a package that is not the current sources (other version, other contract) or the dev variant is refused', async () => {
    const { project: directory } = await project('{ userName: string }', '1.0.0')
    await fakePackage(directory, '0.9.0')
    expect(await refusal(publishCommand({ project: directory, force: false }, quiet))).toContain('it is version 0.9.0, brownfield.version is 1.0.0): run nuib package again.')
    await fakePackage(directory, '1.0.0')
    await writeFile(join(directory, 'src/surfaces.ts'), PROFILE.replace('PROPS', '{ userName: string; age: number }'))
    expect(await refusal(publishCommand({ project: directory, force: false }, quiet))).toContain('its contract differs from the sources')
    await fakePackage(directory, '1.0.0', { variant: 'dev' })
    expect(await refusal(publishCommand({ project: directory, force: false }, quiet))).toBe(
      `${join(directory, '.nuib/out/manifest.json')} is the dev variant; only the release variant is published (the dev variant is for development builds and is never shipped).`,
    )
  })
})

describe('nuib publish: the packaged files must be the manifest\'s, and release builds', () => {
  const xcframeworkSlice = 'ios/ShopReact/ShopReact.xcframework/ios-arm64/ShopReact.framework'

  test('a binary replaced after packaging is refused and nothing is written', async () => {
    const { project: directory, registry } = await project('{ userName: string }', '1.0.0')
    const out = await fakePackage(directory, '1.0.0')
    await writeFile(join(out, xcframeworkSlice, 'ShopReact'), 'a leaking binary')
    const message = await refusal(publishCommand({ project: directory, force: false }, quiet))
    expect(message).toContain(`${xcframeworkSlice}/ShopReact changed after packaging`)
    expect(message).toContain('run nuib package again')
    expect(existsSync(join(registry, 'ShopReact/1.0.0'))).toBe(false)
  })

  test('a dev XCFramework slice beside a release manifest is refused: by its NitroUIBrownfieldVariant and by its hash', async () => {
    const { project: directory } = await project('{ userName: string }', '1.0.0')
    const out = await fakePackage(directory, '1.0.0')
    await writeFile(join(out, xcframeworkSlice, 'Info.plist'), plist('dev'))
    const message = await refusal(publishCommand({ project: directory, force: false }, quiet))
    expect(message).toContain('the ios-arm64 binary is the dev variant (NitroUIBrownfieldVariant); only release is published')
    expect(message).toContain(`${xcframeworkSlice}/Info.plist changed after packaging`)
  })

  test('a dev AAR beside a release manifest is refused by its variant asset', async () => {
    const { project: directory } = await project('{ userName: string }', '1.0.0')
    const out = await fakePackage(directory, '1.0.0')
    const aar = join(out, 'android/maven/dev/example/shop-react/1.0.0/shop-react-1.0.0.aar')
    await rm(aar)
    await fakeAar(aar, 'dev')
    const message = await refusal(publishCommand({ project: directory, force: false }, quiet))
    expect(message).toContain('the AAR is the dev variant (assets/nitro-ui-brownfield/variant); only release is published')
  })

  test('a binary without a variant mark, an added file and a missing slice are refused', async () => {
    const { project: directory } = await project('{ userName: string }', '1.0.0')
    const out = await fakePackage(directory, '1.0.0')
    await writeFile(join(out, xcframeworkSlice, 'Info.plist'), plist(undefined))
    await mkdir(join(out, 'ios/ShopReact/ShopReact.xcframework/ios-arm64-simulator/ShopReact.framework'), { recursive: true })
    await writeFile(join(out, 'ios/ShopReact/ShopReact.xcframework/ios-arm64-simulator/ShopReact.framework/Info.plist'), plist('release'))
    const message = await refusal(publishCommand({ project: directory, force: false }, quiet))
    expect(message).toContain('the ios-arm64 binary is not marked (no NitroUIBrownfieldVariant in its Info.plist)')
    expect(message).toContain('the XCFramework has the slices ios-arm64, ios-arm64-simulator, the manifest records ios-arm64')
    expect(message).toContain('ios/ShopReact/ShopReact.xcframework/ios-arm64-simulator/ShopReact.framework/Info.plist was added after packaging')
  })

  test('a packaged manifest in another format (other.manifest/1) is refused by publish and by check: package again', async () => {
    const { project: directory } = await project('{ userName: string }', '1.0.0')
    const out = await fakePackage(directory, '1.0.0', { otherFormat: true })
    const file = join(out, 'manifest.json')
    const message = `${file}: unsupported manifest schema other.manifest/1; this nuib reads nuib.manifest/6 only. Package again with this version of nuib: nuib package`
    expect(await refusal(publishCommand({ project: directory, force: false }, quiet))).toBe(message)
    expect(await refusal(check({ project: directory, json: false, against: file }))).toBe(message)
  })

  test('a previous published manifest in another format is refused: publish does not compare against it', async () => {
    const { project: directory, registry } = await project('{ userName: string }', '1.0.0')
    await fakePackage(directory, '1.0.0')
    await publishCommand({ project: directory, force: false }, quiet)
    const published = join(registry, 'ShopReact/1.0.0/manifest.json')
    await writeFile(published, JSON.stringify(asOtherFormat(JSON.parse(await readFile(published, 'utf8')) as Manifest)))
    await configure(directory, '1.0.1', registry)
    await fakePackage(directory, '1.0.1')
    expect(await refusal(publishCommand({ project: directory, force: false }, quiet))).toContain(`${published}: unsupported manifest schema other.manifest/1`)
    expect(existsSync(join(registry, 'ShopReact/1.0.1'))).toBe(false)
  })

  test('a format 6 manifest without file hashes is refused for publishing', async () => {
    const { project: directory } = await project('{ userName: string }', '1.0.0')
    await fakePackage(directory, '1.0.0', { noFiles: true })
    expect(await refusal(publishCommand({ project: directory, force: false }, quiet))).toContain('the manifest (nuib.manifest/6) records no file hashes')
  })
})

describe('nuib publish: the check policy gates the publication', () => {
  test('additive → minor is published; a break without a major bump is refused and writes nothing; with it, published', async () => {
    const { project: directory, registry } = await project('{ userName: string }', '1.0.0')
    await fakePackage(directory, '1.0.0')
    await publishCommand({ project: directory, force: false }, quiet)

    await writeFile(join(directory, 'src/surfaces.ts'), PROFILE.replace('PROPS', '{ userName: string; badge?: string }'))
    await configure(directory, '1.1.0', registry)
    await fakePackage(directory, '1.1.0', { binary: 10_002_048 })
    const minor = await publishCommand({ project: directory, force: false }, quiet)
    expect(minor.previous).toBe('1.0.0')
    expect(minor.report.diff.level).toBe('minor')
    expect(minor.sizes.units[0]!.delta?.total).toBe(2048)
    expect(await readFile(join(registry, 'ShopReact/1.1.0/size-report.txt'), 'utf8')).toContain('against 1.0.0')

    await writeFile(join(directory, 'src/surfaces.ts'), PROFILE.replace('PROPS', '{ badge?: string }'))
    await configure(directory, '1.2.0', registry)
    await fakePackage(directory, '1.2.0')
    const refused = await refusal(publishCommand({ project: directory, force: false }, quiet))
    expect(refused).toBe('ShopReact 1.2.0 is not published: nuib check fails (version) against 1.1.0.')
    expect(existsSync(join(registry, 'ShopReact/1.2.0'))).toBe(false)
    expect(existsSync(join(registry, 'maven/dev/example/shop-react/1.2.0'))).toBe(false)
    expect((await readIndex(registry)).artifacts.ShopReact!.versions.map((entry) => entry.version)).toEqual(['1.0.0', '1.1.0'])

    await configure(directory, '2.0.0', registry)
    await fakePackage(directory, '2.0.0')
    const major = await publishCommand({ project: directory, force: false }, quiet)
    expect(major.previous).toBe('1.1.0')
    expect(major.report.diff.level).toBe('major')
    expect(await readFile(join(registry, 'maven/dev/example/shop-react/maven-metadata.xml'), 'utf8')).toContain('<latest>2.0.0</latest>')
  })

  test('nuib check without --against compares with the last published manifest of the configured registry', async () => {
    const { project: directory, registry } = await project('{ userName: string }', '1.0.0')
    await fakePackage(directory, '1.0.0')
    await publishCommand({ project: directory, force: false }, quiet)
    await writeFile(join(directory, 'src/surfaces.ts'), PROFILE.replace('PROPS', '{ badge?: string }'))
    await configure(directory, '1.0.1', registry)
    const report = await runCheck({ project: directory, json: false }, { typeCheck: ok, nitroUIVersion: '0.0.1-alpha.17' })
    expect(report.previous?.source).toBe(`registry ${registry}: ShopReact 1.0.0`)
    expect(report.version.status).toBe('failed')
    expect(report.failures).toEqual(['version'])
  })
})

describe('a registry index in another format (other.registry/1)', () => {
  const oldIndex = '{"schema": "other.registry/1", "artifacts": {"ShopReact": {"versions": []}}}\n'
  const message = (registry: string) =>
    `nuib: ${join(registry, 'registry.json')}: unsupported registry schema other.registry/1; this nuib reads nuib.registry/1 only. ` +
    `The artifacts in it must be published again with this version of nuib: move ${registry} aside, then run nuib package and nuib publish for each version.`

  test('nuib publish exits 1, names both schemas and what to do, and writes nothing', async () => {
    const { project: directory, registry } = await project('{ userName: string }', '1.0.0')
    await fakePackage(directory, '1.0.0')
    await mkdir(registry, { recursive: true })
    await writeFile(join(registry, 'registry.json'), oldIndex)
    const result = nuib(directory, 'publish')
    expect(result.code).toBe(1)
    expect(result.stderr.trim()).toBe(message(registry))
    expect(await readdir(registry)).toEqual(['registry.json'])
    expect(await readFile(join(registry, 'registry.json'), 'utf8')).toBe(oldIndex)
  })

  test('nuib check, which reads the same registry for the previous manifest, exits 1 with the same message', async () => {
    const { project: directory, registry } = await project('{ userName: string }', '1.0.0')
    await mkdir(registry, { recursive: true })
    await writeFile(join(registry, 'registry.json'), oldIndex)
    const result = nuib(directory, 'check')
    expect(result.code).toBe(1)
    expect(result.stderr.trim()).toBe(message(registry))
  })
})
