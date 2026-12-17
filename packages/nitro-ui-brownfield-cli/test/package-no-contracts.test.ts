import { expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { packageCommand, type PackageSteps } from '../src/commands/package'
import type { Context } from '../src/project'
import { contractProject } from './fixture'

/*
 * A project without contracts packages exactly as it did before `nuib package` knew about contracts: the manifest
 * text, key order included, is compared with a golden file written by the code before that change. Versions of the
 * installed tools are replaced by a placeholder, so the file does not move with a release or with the Bun of CI.
 */
const surfaces = join(import.meta.dir, '../../../examples/surfaces')
const golden = join(import.meta.dir, 'golden/manifest-no-contracts.json')

const sizes = { binary: 1, frameworkObject: 1, frameworkCode: 1, facadeCode: 1, bytecode: 1, interface: 1 }
const iosOutput = { engine: 'e'.repeat(64), framework: 'f'.repeat(64), facade: 'a'.repeat(64), module: 'ShopReact', swiftPackage: 'ios/ShopReact', slices: { 'ios-arm64': sizes } }
const androidOutput = { engine: '1'.repeat(64), framework: '2'.repeat(64), facade: '3'.repeat(64), package: 'dev.example.shopreact', repository: 'android/maven', aar: 3, facadeClasses: 4, abis: {} }

function step(platform: 'ios' | 'android', files: Record<string, string>) {
  return async (context: Context) => {
    for (const [path, text] of Object.entries(files)) {
      await mkdir(join(context.out, path, '..'), { recursive: true })
      await writeFile(join(context.out, path), text)
    }
    return { output: platform === 'ios' ? iosOutput : androidOutput, reports: [], modules: [], toolchain: platform === 'ios' ? { xcode: 'Xcode 27.2', swift: '6.4' } : { ndk: '29.0.14206865' } }
  }
}

/** The manifest text with every installed version replaced, so only the shape, the order and the hashes count. */
function pinned(text: string): string {
  const manifest = JSON.parse(text) as { nitroUIVersion: string; nativeModules: { version: string }[]; toolchain: Record<string, string> }
  manifest.nitroUIVersion = '<version>'
  for (const module of manifest.nativeModules) module.version = '<version>'
  for (const tool of ['bun', 'nuib', 'hermes']) manifest.toolchain[tool] = '<version>'
  return `${JSON.stringify(manifest, null, 2)}\n`
}

test('a project without contracts: the manifest is byte for byte the one written before contracts existed', async () => {
  const project = await contractProject({
    'package.json': JSON.stringify({
      name: 'shop',
      brownfield: { name: 'ShopReact', version: '1.0.0', ios: { minimum: '16.0' }, android: { minSdk: 26, group: 'dev.example', artifact: 'shop-react' } },
    }),
    'src/surfaces.ts': "import { registerSurface } from 'nitro-ui-brownfield'\nregisterSurface('Profile', (props: { userName: string; filter?: 'all' | 'lastMonth' }) => props)\nregisterSurface('Cart', (props: { label: string }) => props)\n",
  })
  await symlink(join(surfaces, 'node_modules'), join(project, 'node_modules'))
  const out = join(await mkdtemp(join(tmpdir(), 'nuib-golden-')), 'out')
  const steps: PackageSteps = {
    ios: step('ios', { 'ios/ShopReact/ShopReact.xcframework/ios-arm64/ShopReact.framework/ShopReact': 'binary' }) as never,
    android: step('android', { 'android/maven/dev/example/shop-react/1.0.0/shop-react-1.0.0.aar': 'aar' }) as never,
  }
  const lines: string[] = []
  await packageCommand({ project, out, cacheDir: join(out, '..', 'cache'), platform: 'all', iosSlices: ['device'], androidAbis: ['arm64-v8a'], iosExportList: true, variant: 'release' }, (line) => lines.push(line), steps)
  const text = pinned(await readFile(join(out, 'manifest.json'), 'utf8'))
  if (process.env.UPDATE_GOLDEN === '1' || !existsSync(golden)) {
    if (process.env.UPDATE_GOLDEN !== '1') throw new Error(`No golden file ${golden}; run UPDATE_GOLDEN=1 bun test and review it.`)
    await writeFile(golden, text)
  }
  expect(text).toBe(await readFile(golden, 'utf8'))
  // Nothing about contracts is printed for a project that has none and does not install the library.
  expect(lines.filter((line) => /contracts?:/.test(line) && !line.startsWith('contract: 2 surfaces'))).toEqual([])
}, 60_000)
