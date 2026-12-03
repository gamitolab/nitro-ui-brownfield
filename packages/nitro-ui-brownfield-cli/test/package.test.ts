import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parsePackageArguments } from '../src/commands/package'
import { androidAbiNotice } from '../src/android'
import { checkSliceVariant, countSteps, frameworkEntryPath, swiftPackageManifest } from '../src/ios'
import { run } from '../src/process'

describe('nuib package arguments', () => {
  test('defaults: platforms from the key, both slices, arm64-v8a, export list on', () => {
    expect(parsePackageArguments([], '/app')).toEqual({ project: '/app', iosSlices: ['simulator', 'device'], androidAbis: ['arm64-v8a'], iosExportList: true, variant: 'release' })
  })

  test('reads every option, resolving paths against the current directory', () => {
    expect(parsePackageArguments(['--platform', 'ios', '--out', 'dist', '--cache-dir', '/tmp/c', '--ios-slices', 'simulator', '--android-abis', 'arm64-v8a,x86_64'], '/app')).toEqual({
      platform: 'ios',
      out: '/app/dist',
      cacheDir: '/tmp/c',
      project: '/app',
      iosSlices: ['simulator'],
      androidAbis: ['arm64-v8a', 'x86_64'],
      iosExportList: true,
      variant: 'release',
    })
    expect(parsePackageArguments(['--help'], '/app')).toBe('help')
  })

  test('rejects what it does not know', () => {
    expect(() => parsePackageArguments(['--platform', 'web'], '/app')).toThrow('--platform must be ios, android or all, got "web"')
    expect(() => parsePackageArguments(['--ios-slices', 'catalyst'], '/app')).toThrow('--ios-slices takes simulator and device, got "catalyst"')
    expect(() => parsePackageArguments(['--out'], '/app')).toThrow('--out needs a value')
    expect(() => parsePackageArguments(['--fast'], '/app')).toThrow('Unknown option "--fast". Run nuib package --help.')
  })
})

describe('xcodebuild step count', () => {
  test('separates the facade compile, the framework compile and the final link from the engine steps', () => {
    const log = [
      'CompileC /dd/Objects-normal/arm64/HybridObject.o /src/HybridObject.cpp normal arm64 c++ com.apple.compilers.llvm.clang.1_0.compiler',
      "SwiftCompile normal arm64 /src/ios/EngineImpl.swift (in target 'NitroBrownfieldCore' from project 'ShopReact')",
      "SwiftCompile normal arm64 /stage/facade/ShopReact+Surfaces.swift (in target 'ShopReact' from project 'ShopReact')",
      "SwiftEmitModule normal arm64 Emitting\\ module\\ for\\ ShopReact (in target 'ShopReact' from project 'ShopReact')",
      'CompileC /dd/ShopReactContent.build/Objects-normal/arm64/NitroUIFramework.o /stage/content/NitroUIFramework.c normal arm64 c',
      'Ld /dd/Products/PackageFrameworks/ShopReact.framework/ShopReact normal',
      'note: something else',
    ].join('\n')
    expect(countSteps(log, 'ShopReact')).toEqual({ engine: '1 CompileC, 1 SwiftCompile, 0 Libtool, 0 Ld', facade: '1 SwiftCompile, 1 SwiftEmitModule', framework: true, link: true })
    expect(countSteps('', 'ShopReact')).toEqual({ engine: '0 CompileC, 0 SwiftCompile, 0 Libtool, 0 Ld', facade: '0 SwiftCompile, 0 SwiftEmitModule', framework: false, link: false })
  })
})

describe('iOS framework object cache key', () => {
  const entry = '/cache/engine/ios/abc'
  const fingerprint = 'f'.repeat(64)
  const facade = 'a'.repeat(64)
  const source = 'c'.repeat(64)

  test('holds the slice, the fingerprint, the facade key and the SHA-256 of the compiled NitroUIFramework.c', () => {
    expect(frameworkEntryPath(entry, 'device', fingerprint, facade, source)).toBe(`${entry}/framework/device/${fingerprint}/${'a'.repeat(20)}/${'c'.repeat(20)}`)
  })

  test('the same C, fingerprint and facade hit the same entry (an app-only change: main.hbc is not an input)', () => {
    expect(frameworkEntryPath(entry, 'simulator', fingerprint, facade, source)).toBe(frameworkEntryPath(entry, 'simulator', fingerprint, facade, source))
  })

  test('C produced differently for the same JavaScript (same fingerprint) is another entry', () => {
    expect(frameworkEntryPath(entry, 'simulator', fingerprint, facade, 'd'.repeat(64))).not.toBe(frameworkEntryPath(entry, 'simulator', fingerprint, facade, source))
  })
})

describe('SwiftPM wrapper', () => {
  test('is one binary target behind one product named after the artifact', () => {
    const manifest = swiftPackageManifest('ShopReact', '16.0')
    expect(manifest).toContain('name: "ShopReact"')
    expect(manifest).toContain('platforms: [.iOS("16.0")]')
    expect(manifest).toContain('products: [.library(name: "ShopReact", targets: ["ShopReact"])]')
    expect(manifest).toContain('targets: [.binaryTarget(name: "ShopReact", path: "ShopReact.xcframework")]')
    expect(manifest).toContain('`import ShopReact`')
  })
})

describe('iOS variant check of a packaged slice', () => {
  const exec = (command: string[]) => run(command)
  async function slice(binaryText: string, variant: string | undefined, devServer: string | undefined = variant === 'dev' ? 'http://localhost:8081' : undefined) {
    const directory = await mkdtemp(join(tmpdir(), 'nuib-slice-'))
    await writeFile(join(directory, 'HostUI'), `\u0000\u0001${binaryText}\u0000padding`)
    const key =
      (variant === undefined ? '' : `<key>NitroUIBrownfieldVariant</key><string>${variant}</string>`) +
      (devServer === undefined ? '' : `<key>NitroUIBrownfieldDevServerURL</key><string>${devServer}</string>`)
    await writeFile(join(directory, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>${key}</dict></plist>\n`)
    return { binary: join(directory, 'HostUI'), plist: join(directory, 'Info.plist') }
  }

  test('a release binary with development code is refused, naming the markers found', async () => {
    const { binary, plist } = await slice('NitroBrownfieldDevServer DevBundleLoader client.js', 'release')
    await expect(checkSliceVariant(binary, plist, 'release', 'device', exec)).rejects.toThrow(/the release device binary contains development code \(\d+ strings matching .*DevBundleLoader/)
  })

  test('a clean release binary passes; a dev binary must contain the development code', async () => {
    const clean = await slice('BrownfieldRuntime SurfaceHostView', 'release')
    expect(await checkSliceVariant(clean.binary, clean.plist, 'release', 'simulator', exec)).toBe(0)
    const dev = await slice('DevBundleLoader nitro-ui-brownfield-dev', 'dev')
    expect(await checkSliceVariant(dev.binary, dev.plist, 'dev', 'simulator', exec)).toBeGreaterThan(0)
    const empty = await slice('BrownfieldRuntime', 'dev')
    await expect(checkSliceVariant(empty.binary, empty.plist, 'dev', 'simulator', exec)).rejects.toThrow('the dev simulator binary contains no development code')
  })

  test('the Info.plist must record the variant being packaged', async () => {
    const missing = await slice('BrownfieldRuntime', undefined)
    await expect(checkSliceVariant(missing.binary, missing.plist, 'release', 'device', exec)).rejects.toThrow('the device slice records NitroUIBrownfieldVariant "(none)", not "release"')
    const wrong = await slice('BrownfieldRuntime', 'dev')
    await expect(checkSliceVariant(wrong.binary, wrong.plist, 'release', 'device', exec)).rejects.toThrow('the device slice records NitroUIBrownfieldVariant "dev", not "release"')
  })

  test('the dev slice records the dev server URL in NitroUIBrownfieldDevServerURL; the release slice carries no URL', async () => {
    const dev = await slice('DevBundleLoader', 'dev', 'http://localhost:8090')
    expect(await checkSliceVariant(dev.binary, dev.plist, 'dev', 'simulator', exec, 'http://localhost:8090')).toBeGreaterThan(0)
    await expect(checkSliceVariant(dev.binary, dev.plist, 'dev', 'simulator', exec, 'http://localhost:8081')).rejects.toThrow(
      'the simulator slice records NitroUIBrownfieldDevServerURL "http://localhost:8090", not "http://localhost:8081"',
    )
    const none = await slice('DevBundleLoader', 'dev', '')
    await expect(checkSliceVariant(none.binary, none.plist, 'dev', 'simulator', exec, 'http://localhost:8081')).rejects.toThrow(
      'the simulator slice records NitroUIBrownfieldDevServerURL "", not "http://localhost:8081"',
    )
    const leaked = await slice('BrownfieldRuntime', 'release', 'http://localhost:8081')
    await expect(checkSliceVariant(leaked.binary, leaked.plist, 'release', 'device', exec)).rejects.toThrow(
      'the release device slice records NitroUIBrownfieldDevServerURL "http://localhost:8081"; the release variant carries no dev server URL',
    )
  })
})

describe('Android ABI notice', () => {
  test('names the ABIs the AAR\'s own natives cover and the abiFilters line a consumer needs; it is a notice, not a failure', () => {
    const notice = androidAbiNotice(['arm64-v8a'])
    expect(notice).toContain("notice: the AAR's own native libraries cover arm64-v8a only")
    expect(notice).toContain('ndk { abiFilters += "arm64-v8a" }')
    expect(notice).toContain('UnsatisfiedLinkError')
    expect(androidAbiNotice(['arm64-v8a', 'x86_64'])).toContain('cover arm64-v8a, x86_64 only')
    expect(androidAbiNotice(['arm64-v8a', 'x86_64'])).toContain('abiFilters += listOf("arm64-v8a", "x86_64")')
  })
})

describe('package-android.sh resolves from the project, not from a repository layout', () => {
  const script = join(import.meta.dirname, '../../nitro-ui-brownfield/scripts/package-android.sh')

  async function prepared() {
    const root = await mkdtemp(join(tmpdir(), 'nuib-android-plan-'))
    const project = join(root, 'app')
    const cli = join(root, 'store/nitro-ui-cli')
    await mkdir(join(project, '.nitro/android'), { recursive: true })
    await mkdir(join(cli, 'android/project'), { recursive: true })
    await writeFile(join(cli, 'android/project/gradlew'), '#!/bin/sh\n')
    await writeFile(join(project, '.nitro/android/paths.properties'), `cliDirectory=${cli}\nruntimeDirectory=${cli}/runtime\nconfigDirectory=${project}/.nitro/android\n`)
    return { project: await realpath(project), cli }
  }

  test("PLAN=1 takes nitro-ui-cli's wrapper and puts outputs and Gradle's build directories under the project", async () => {
    const { project, cli } = await prepared()
    const plan = JSON.parse(await run([script, project], { env: { PLAN: '1', SKIP_PREPARE: '1', ARTIFACT: 'shop', VERSION: '1.0.0' } }))
    expect(plan.wrapper).toBe(join(cli, 'android/project/gradlew'))
    expect(plan.repository).toBe(join(project, '.nuib/out/android/maven'))
    expect(plan.buildDirectory).toBe(join(project, '.nuib/cache/android/packaging'))
    expect(plan.aar).toBe(join(project, '.nuib/cache/android/packaging/aar/outputs/shop-1.0.0.aar'))
    expect(plan.pom).toBe(join(project, '.nuib/cache/android/packaging/aar/publications/release/pom-default.xml'))
    expect(plan.gradle[0].slice(0, 2)).toEqual(['sh', plan.wrapper])
    expect(plan.gradle[0]).toContain(`-PbrownfieldBuildDirectory=${plan.buildDirectory}`)
    expect(plan.gradle[1]).toContain(':aar:publishReleasePublicationToLocalRepository')
  })

  test('GRADLEW and BUILD_DIRECTORY override; no project argument is a usage error', async () => {
    const { project } = await prepared()
    const plan = JSON.parse(await run([script, project], { env: { PLAN: '1', SKIP_PREPARE: '1', GRADLEW: '/opt/gradlew', BUILD_DIRECTORY: '/tmp/b' } }).catch(() => '{}'))
    expect(plan).toEqual({})
    await writeFile(join(project, 'gradlew'), '')
    const overridden = JSON.parse(await run([script, project], { env: { PLAN: '1', SKIP_PREPARE: '1', GRADLEW: join(project, 'gradlew'), BUILD_DIRECTORY: join(project, 'b') } }))
    expect(overridden.wrapper).toBe(join(project, 'gradlew'))
    expect(overridden.aar).toStartWith(join(project, 'b/aar/outputs/'))
    await expect(run([script], { env: { PLAN: '1' } })).rejects.toThrow('usage: package-android.sh <React project directory>')
  })
})
