import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { packageCommand, type PackageSteps } from '../../src/commands/package'
import { STAGING_DIRECTORY } from '../../src/packaged'
import { leakForbidList } from '../../src/platform/leaks'
import type { Context } from '../../src/project'
import { contractProject } from '../fixture'
import { binary, homePath, zip } from './zip'

const surfaces = join(import.meta.dir, '../../../../examples/surfaces')

/** A React project for Android whose packages resolve from the example project's node_modules. */
async function androidProject(): Promise<string> {
  const project = await contractProject({
    'package.json': JSON.stringify({ name: 'shop', brownfield: { name: 'ShopReact', version: '1.0.0', android: { minSdk: 26, group: 'dev.example', artifact: 'shop-react' } } }),
    'src/surfaces.ts': "import { registerSurface } from 'nitro-ui-brownfield'\nregisterSurface('Profile', (props: { userName: string }) => props)\n",
  })
  await symlink(join(surfaces, 'node_modules'), join(project, 'node_modules'))
  return project
}

const AAR = 'android/maven/dev/example/shop-react/1.0.0/shop-react-1.0.0.aar'
const androidOutput = { engine: 'e', framework: 'f', facade: 'a', package: 'dev.example.shopreact', repository: 'android/maven', aar: 3, abis: {} }

/** A fake Android build step: writes `files` into the staged output it is given, as the real step does. */
function android(files: Record<string, Buffer | string>): PackageSteps {
  return {
    ios: (async () => {
      throw new Error('not used')
    }) as never,
    android: (async (context: Context) => {
      for (const [path, content] of Object.entries(files)) {
        await mkdir(join(context.out, path, '..'), { recursive: true })
        await writeFile(join(context.out, path), content)
      }
      return { output: androidOutput, reports: [], modules: [], toolchain: {} }
    }) as never,
  }
}

async function run(files: Record<string, Buffer | string>, variant: 'release' | 'dev' = 'release') {
  const project = await androidProject()
  const out = join(await mkdtemp(join(tmpdir(), 'nuib-leak-check-')), 'out')
  const lines: string[] = []
  const options = { project, out, cacheDir: join(out, '..', 'cache'), platform: 'android' as const, iosSlices: ['device' as const], androidAbis: ['arm64-v8a'], iosExportList: true, variant }
  const result = packageCommand(options, (line) => lines.push(line), android(files))
  return { project, out, lines, result }
}

const leak = `${homePath('Users', 'repo')}/packages/net/third-party/lws.c`

describe('nuib package checks the packaged artifacts for build-machine paths', () => {
  test('a release AAR whose .so leaks: the run fails naming file, offset and text; nothing is promoted, no manifest', async () => {
    const { out, result } = await run({ [AAR]: zip({ 'jni/arm64-v8a/libNitroUIRuntime.so': binary(leak) }) })
    await expect(result).rejects.toThrow(
      `android: the packaged artifacts carry build-machine paths; nothing was published to ${out}.\n${AAR}!/jni/arm64-v8a/libNitroUIRuntime.so: 1 finding\n  0x48 home-directory ${leak}`,
    )
    expect(existsSync(join(out, AAR))).toBe(false)
    expect(existsSync(join(out, 'manifest.json'))).toBe(false)
    expect(existsSync(join(out, STAGING_DIRECTORY))).toBe(false)
  }, 60_000)

  test('a leak under symbols/ fails the release run too', async () => {
    const { result } = await run({ [AAR]: zip({ 'jni/arm64-v8a/libA.so': binary('./a.c') }), 'symbols/android/arm64-v8a/libA.so': binary(leak) })
    await expect(result).rejects.toThrow('symbols/android/arm64-v8a/libA.so: 1 finding')
  }, 60_000)

  test('clean artifacts: the run passes and logs the check', async () => {
    const { out, lines, result } = await run({ [AAR]: zip({ 'jni/arm64-v8a/libA.so': binary('./a.c') }), 'symbols/android/arm64-v8a/libA.so': binary('./a.c') })
    await result
    expect(lines.some((line) => /^android: leak check: no build-machine path in 2 files and 1 archive entries \(\d+ bytes\)$/.test(line))).toBe(true)
    expect(await readFile(join(out, AAR))).toBeInstanceOf(Buffer)
    expect(existsSync(join(out, 'manifest.json'))).toBe(true)
  }, 60_000)

  test('a step that writes nothing: nothing to scan, the run passes', async () => {
    const { lines, result } = await run({})
    await result
    expect(lines).toContain('android: leak check: nothing was written')
  }, 60_000)

  test('the dev variant, never published, warns and still packages', async () => {
    const { out, lines, result } = await run({ [AAR]: zip({ 'jni/arm64-v8a/libA.so': binary(leak) }) }, 'dev')
    await result
    expect(lines).toContain(`android: warning: the dev artifacts carry build-machine paths (the release variant fails on this):`)
    expect(existsSync(join(out, AAR))).toBe(true)
  }, 60_000)

  test('the project directory, the workspace root and the home directory are forbidden, plus ARTIFACT_LEAK_FORBID', () => {
    const list = leakForbidList({ project: '/work/apps/shop', workspace: '/work', home: '/root', env: { ARTIFACT_LEAK_FORBID: 'repo-folder' } })
    // One-segment paths such as /root would match unrelated text, so they are left to the built-in rules.
    expect(list).toEqual(['/work/apps/shop', 'repo-folder'])
    expect(leakForbidList({ project: '/opt/build/app', workspace: '/opt/build', home: '/opt/home', env: {} })).toEqual(['/opt/build/app', '/opt/build', '/opt/home'])
  })
})
