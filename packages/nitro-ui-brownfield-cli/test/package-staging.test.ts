import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { packageCommand, type PackageSteps } from '../src/commands/package'
import type { Context } from '../src/project'
import { promoteStaged, STAGING_DIRECTORY } from '../src/packaged'
import { contractProject } from './fixture'

const surfaces = join(import.meta.dir, '../../../examples/surfaces')

/** A React project configured for both platforms whose packages resolve from the example project's node_modules. */
async function bothPlatforms(): Promise<string> {
  const project = await contractProject({
    'package.json': JSON.stringify({
      name: 'shop',
      brownfield: { name: 'ShopReact', version: '1.0.0', ios: { minimum: '16.0' }, android: { minSdk: 26, group: 'dev.example', artifact: 'shop-react' } },
    }),
    'src/surfaces.ts': "import { registerSurface } from 'nitro-ui-brownfield'\nregisterSurface('Profile', (props: { userName: string }) => props)\n",
  })
  await symlink(join(surfaces, 'node_modules'), join(project, 'node_modules'))
  return project
}

async function write(root: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true })
    await writeFile(join(root, path), text)
  }
}

const sizes = { binary: 1, frameworkObject: 1, bytecode: 1, interface: 1 }
const iosOutput = { engine: 'e', framework: 'f', facade: 'a', module: 'ShopReact', swiftPackage: 'ios/ShopReact', slices: { 'ios-arm64': sizes } }
const androidOutput = { engine: 'e', framework: 'f', facade: 'a', package: 'dev.example.shopreact', repository: 'android/maven', aar: 3, abis: {} }

/** A platform step that writes `files` into the directory it is given as `out`, then succeeds or throws. */
function step(platform: 'ios' | 'android', files: Record<string, string>, outcome: 'ok' | Error, seen: string[]) {
  return async (context: Context) => {
    seen.push(context.out)
    await write(context.out, files)
    if (outcome instanceof Error) throw outcome
    return { output: platform === 'ios' ? iosOutput : androidOutput, reports: [], modules: [], toolchain: {} }
  }
}

const quiet = () => {}
const options = (project: string, out: string) => ({ project, out, cacheDir: join(out, '..', 'cache'), iosSlices: ['device' as const], androidAbis: ['arm64-v8a'], iosExportList: true, variant: 'release' as const })

describe('nuib package stages each platform and writes the manifest last', () => {
  test('promoteStaged replaces the staged second-level directories and leaves the rest of <out>', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nuib-promote-'))
    const out = join(root, 'out')
    await write(out, { 'ios/ShopReact/old.txt': 'old', 'android/maven/a.txt': 'kept', 'symbols/ios/old.map': 'old', 'manifest.json': '{}' })
    await write(join(root, 'staging'), { 'ios/ShopReact/new.txt': 'new', 'symbols/ios/new.map': 'new' })
    expect(await promoteStaged(join(root, 'staging'), out)).toEqual(['ios/ShopReact', 'symbols/ios'])
    expect(existsSync(join(out, 'ios/ShopReact/old.txt'))).toBe(false)
    expect(await readFile(join(out, 'ios/ShopReact/new.txt'), 'utf8')).toBe('new')
    expect(existsSync(join(out, 'symbols/ios/old.map'))).toBe(false)
    expect(await readFile(join(out, 'android/maven/a.txt'), 'utf8')).toBe('kept')
    expect(existsSync(join(root, 'staging'))).toBe(false)
  })

  test('a step that fails after writing (a failed leak barrier) leaves the previous binaries and no manifest', async () => {
    const project = await bothPlatforms()
    const out = join(await mkdtemp(join(tmpdir(), 'nuib-staged-')), 'out')
    await write(out, { 'manifest.json': '{"schema":"nuib.manifest/6"}', 'ios/ShopReact/ShopReact.xcframework/ios-arm64/ShopReact.framework/ShopReact': 'previous', '.nuib-out': '' })
    const seen: string[] = []
    const steps: PackageSteps = { ios: step('ios', { 'ios/ShopReact/ShopReact.xcframework/ios-arm64/ShopReact.framework/ShopReact': 'leaking' }, new Error('leak barrier failed'), seen) as never, android: step('android', {}, 'ok', seen) as never }
    await expect(packageCommand({ ...options(project, out), platform: 'ios' }, quiet, steps)).rejects.toThrow('leak barrier failed')
    expect(seen).toEqual([join(out, STAGING_DIRECTORY, 'ios')])
    expect(existsSync(join(out, 'manifest.json'))).toBe(false)
    expect(await readFile(join(out, 'ios/ShopReact/ShopReact.xcframework/ios-arm64/ShopReact.framework/ShopReact'), 'utf8')).toBe('previous')
    expect(existsSync(join(out, STAGING_DIRECTORY))).toBe(false)
  }, 60_000)

  test('iOS packaged, Android failed: the iOS output is in place, but there is no manifest to publish it under', async () => {
    const project = await bothPlatforms()
    const out = join(await mkdtemp(join(tmpdir(), 'nuib-staged-')), 'out')
    await write(out, { 'manifest.json': '{"schema":"nuib.manifest/6"}', '.nuib-out': '' })
    const seen: string[] = []
    const steps: PackageSteps = {
      ios: step('ios', { 'ios/ShopReact/ShopReact.xcframework/ios-arm64/ShopReact.framework/ShopReact': 'dev binary' }, 'ok', seen) as never,
      android: step('android', { 'android/maven/x.aar': 'half' }, new Error('Gradle failed'), seen) as never,
    }
    await expect(packageCommand({ ...options(project, out), platform: 'all', variant: 'dev' }, quiet, steps)).rejects.toThrow('Gradle failed')
    expect(existsSync(join(out, 'manifest.json'))).toBe(false)
    expect(existsSync(join(out, 'android/maven/x.aar'))).toBe(false)
    expect(existsSync(join(out, 'ios/ShopReact/ShopReact.xcframework'))).toBe(true)
  }, 60_000)

  test('both steps pass: their outputs are moved into place and the manifest (schema 5) records each file\'s SHA-256', async () => {
    const project = await bothPlatforms()
    const out = join(await mkdtemp(join(tmpdir(), 'nuib-staged-')), 'out')
    const seen: string[] = []
    const steps: PackageSteps = {
      ios: step('ios', { 'ios/ShopReact/ShopReact.xcframework/ios-arm64/ShopReact.framework/ShopReact': 'binary', 'symbols/ios/main.hbc.map': '{}' }, 'ok', seen) as never,
      android: step('android', { 'android/maven/dev/example/shop-react/1.0.0/shop-react-1.0.0.aar': 'aar', 'android/maven/dev/example/shop-react/1.0.0/shop-react-1.0.0.pom': 'pom' }, 'ok', seen) as never,
    }
    const { manifest } = await packageCommand({ ...options(project, out), platform: 'all' }, quiet, steps)
    expect(seen).toEqual([join(out, STAGING_DIRECTORY, 'ios'), join(out, STAGING_DIRECTORY, 'android')])
    expect(manifest.schema).toBe('nuib.manifest/6')
    expect(Object.keys(manifest.files!)).toEqual([
      'android/maven/dev/example/shop-react/1.0.0/shop-react-1.0.0.aar',
      'android/maven/dev/example/shop-react/1.0.0/shop-react-1.0.0.pom',
      'ios/ShopReact/ShopReact.xcframework/ios-arm64/ShopReact.framework/ShopReact',
    ])
    expect(manifest.files!['ios/ShopReact/ShopReact.xcframework/ios-arm64/ShopReact.framework/ShopReact']).toBe(new Bun.CryptoHasher('sha256').update('binary').digest('hex'))
    expect(JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8')).files).toEqual(manifest.files)
    expect(await readFile(join(out, 'symbols/ios/main.hbc.map'), 'utf8')).toBe('{}')
    expect(existsSync(join(out, STAGING_DIRECTORY))).toBe(false)
  }, 60_000)
})

describe('a recorded link refuses a release build, not a dev one', () => {
  const ok: PackageSteps = {
    ios: (async () => ({ output: iosOutput, reports: [], modules: [], toolchain: {} })) as never,
    android: (async () => ({ output: androidOutput, reports: [], modules: [], toolchain: {} })) as never,
  }
  const link = { platform: 'android', target: '/apps/native', project: '/apps/native', file: '/gradle/init.d/nuib-link-1.gradle', created: true, artifact: '/react/.nuib/out-dev/android/maven', variant: 'dev' }

  test('nuib package --variant release is refused and writes nothing; the dev variant still packages; nuib link may package release', async () => {
    const project = await bothPlatforms()
    await write(project, { '.nuib/links.json': JSON.stringify([link]) })
    const out = join(await mkdtemp(join(tmpdir(), 'nuib-linked-')), 'out')
    await expect(packageCommand({ ...options(project, out), platform: 'android' }, quiet, ok)).rejects.toThrow(
      'nuib package --variant release refuses while a link is recorded in .nuib/links.json: /apps/native (android, dev variant from /react/.nuib/out-dev/android/maven).',
    )
    expect(existsSync(out)).toBe(false)
    await packageCommand({ ...options(project, out), platform: 'android', variant: 'dev' }, quiet, ok)
    expect(existsSync(join(out, 'manifest.json'))).toBe(true)
    await packageCommand({ ...options(project, out), platform: 'android', allowLinks: true }, quiet, ok)
  }, 60_000)
})

describe('the dev server URL the dev artifact records', () => {
  async function recorded(brownfield: Record<string, unknown>, variant: 'release' | 'dev', devServerUrl?: string) {
    const project = await bothPlatforms()
    await write(project, { 'package.json': JSON.stringify({ name: 'shop', brownfield: { name: 'ShopReact', version: '1.0.0', ios: { minimum: '16.0' }, ...brownfield } }) })
    const seen: (string | undefined)[] = []
    const steps: PackageSteps = {
      ios: (async (context: Context) => {
        seen.push(context.devServer)
        return { output: iosOutput, reports: [], modules: [], toolchain: {} }
      }) as never,
      android: (async () => ({ output: androidOutput, reports: [], modules: [], toolchain: {} })) as never,
    }
    const out = join(await mkdtemp(join(tmpdir(), 'nuib-devurl-')), 'out')
    await packageCommand({ ...options(project, out), platform: 'ios', variant, ...(devServerUrl === undefined ? {} : { devServerUrl }) }, quiet, steps)
    return seen[0]
  }

  test('dev: http://localhost:<dev.port>, 8081 without dev.port; release: none', async () => {
    expect(await recorded({ dev: { port: 8090 } }, 'dev')).toBe('http://localhost:8090')
    expect(await recorded({}, 'dev')).toBe('http://localhost:8081')
    expect(await recorded({ dev: { port: 8090 } }, 'release')).toBeUndefined()
  }, 60_000)

  test('nuib dev passes the port it serves on, so the recorded URL and the server agree', async () => {
    expect(await recorded({ dev: { port: 8090 } }, 'dev', 'http://localhost:8092')).toBe('http://localhost:8092')
  }, 60_000)
})

describe('nuib package --out refuses a directory it did not create', () => {
  const ok: PackageSteps = {
    ios: (async () => ({ output: iosOutput, reports: [], modules: [], toolchain: {} })) as never,
    android: (async () => ({ output: androidOutput, reports: [], modules: [], toolchain: {} })) as never,
  }

  test('an existing non-empty directory without the .nuib-out marker is refused and left untouched', async () => {
    const project = await bothPlatforms()
    const app = join(await mkdtemp(join(tmpdir(), 'nuib-foreign-')), 'native-app')
    await write(app, { 'ios/ShopReact/AppDelegate.swift': 'the native app', 'symbols/ios/notes.txt': 'mine' })
    await expect(packageCommand({ ...options(project, app), platform: 'ios' }, quiet, ok)).rejects.toThrow(
      `${app} is not empty and nuib package did not create it (no .nuib-out marker): pass an empty or new directory to --out`,
    )
    expect(await readFile(join(app, 'ios/ShopReact/AppDelegate.swift'), 'utf8')).toBe('the native app')
    expect(existsSync(join(app, '.nuib-out'))).toBe(false)
  }, 60_000)

  test('a new or empty directory is used and marked; a marked one is used again', async () => {
    const project = await bothPlatforms()
    const out = join(await mkdtemp(join(tmpdir(), 'nuib-new-')), 'out')
    await packageCommand({ ...options(project, out), platform: 'ios' }, quiet, ok)
    expect(existsSync(join(out, '.nuib-out'))).toBe(true)
    await packageCommand({ ...options(project, out), platform: 'ios' }, quiet, ok)
    expect(existsSync(join(out, 'manifest.json'))).toBe(true)
  }, 60_000)

  test('the default .nuib/out keeps working, including an output written before the marker existed', async () => {
    const project = await bothPlatforms()
    await write(join(project, '.nuib/out'), { 'manifest.json': '{"schema":"nuib.manifest/6"}', 'ios/ShopReact/old.txt': 'old' })
    const { out } = await packageCommand({ ...options(project, ''), out: undefined, cacheDir: join(project, '.nuib/cache'), platform: 'ios' }, quiet, ok)
    expect(out).toBe(join(project, '.nuib/out'))
    expect(existsSync(join(out, '.nuib-out'))).toBe(true)
    expect(existsSync(join(out, 'manifest.json'))).toBe(true)
  }, 60_000)
})
