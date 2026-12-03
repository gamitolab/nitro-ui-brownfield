import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { macOSRequired } from '../src/runtime'

const cli = join(import.meta.dir, '../src/cli.ts')
const asLinux = join(import.meta.dir, 'as-linux.ts')

/** nuib run as on a Linux machine (process.platform is linux). */
function nuibOnLinux(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, '--preload', asLinux, cli, ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
  return { code: result.exitCode, stderr: result.stderr.toString(), stdout: result.stdout.toString() }
}

async function project(platforms: { ios?: boolean; android?: boolean }, hosts = false): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'nuib-host-system-'))
  const brownfield: Record<string, unknown> = { name: 'ShopReact', version: '1.0.0' }
  if (platforms.ios === true) brownfield.ios = { minimum: '16.0' }
  if (platforms.android === true) brownfield.android = { minSdk: 26, group: 'dev.example', artifact: 'shop-react' }
  if (hosts) brownfield.hosts = { ios: '../ios-app', android: '../android-app' }
  await writeFile(join(directory, 'package.json'), JSON.stringify({ name: 'app', brownfield }))
  return directory
}

describe('building for iOS needs macOS', () => {
  test('the check prints one line, and only off macOS and only for iOS', () => {
    const lines: string[] = []
    const print = (line: string) => lines.push(line)
    expect(macOSRequired('nuib package', ['ios', 'android'], 'nuib package --platform android', 'linux', print)).toBe(true)
    expect(macOSRequired('nuib package', ['ios'], undefined, 'win32', print)).toBe(true)
    expect(macOSRequired('nuib package', ['ios'], undefined, 'darwin', print)).toBe(false)
    expect(macOSRequired('nuib package', ['android'], undefined, 'linux', print)).toBe(false)
    expect(lines).toEqual([
      'nuib package: building for iOS needs macOS with Xcode, and this system is linux. On this system: nuib package --platform android',
      'nuib package: building for iOS needs macOS with Xcode, and this system is win32',
    ])
  })

  test('nuib package on Linux with both platforms configured refuses in one line, names --platform android, and writes nothing', async () => {
    const directory = await project({ ios: true, android: true })
    for (const args of [['package'], ['package', '--platform', 'all'], ['package', '--plan']]) {
      const result = nuibOnLinux(directory, ...args)
      expect(result.code).toBe(1)
      expect(result.stderr.trim()).toBe('nuib package: building for iOS needs macOS with Xcode, and this system is linux. On this system: nuib package --platform android')
      expect(existsSync(join(directory, '.nuib'))).toBe(false)
    }
  })

  test('nuib package --platform ios on Linux, or an iOS-only project, refuses without an alternative', async () => {
    for (const [platforms, args] of [[{ ios: true, android: true }, ['package', '--platform', 'ios']], [{ ios: true }, ['package']]] as const) {
      const directory = await project(platforms)
      const result = nuibOnLinux(directory, ...args)
      expect(result.code).toBe(1)
      expect(result.stderr.trim()).toBe('nuib package: building for iOS needs macOS with Xcode, and this system is linux')
      expect(existsSync(join(directory, '.nuib'))).toBe(false)
    }
  })

  test('the Android half passes the check on Linux (it then needs the project\'s packages, absent here)', async () => {
    const directory = await project({ ios: true, android: true })
    const result = nuibOnLinux(directory, 'package', '--platform', 'android')
    expect(result.stderr).not.toContain('needs macOS')
  })

  test('nuib dev ios and nuib link for iOS refuse on Linux before any work; nuib dev android does not', async () => {
    const directory = await project({ ios: true, android: true }, true)
    const dev = nuibOnLinux(directory, 'dev', 'ios')
    expect(dev.code).toBe(1)
    expect(dev.stderr.trim()).toBe('nuib dev ios: building for iOS needs macOS with Xcode, and this system is linux. On this system: nuib dev (the dev server) and nuib dev android')
    const viewer = nuibOnLinux(directory, 'dev', 'ios', '--viewer')
    expect(viewer.code).toBe(1)
    expect(viewer.stderr).toContain('nuib dev ios: building for iOS needs macOS with Xcode')
    const link = nuibOnLinux(directory, 'link', '../ios-app')
    expect(link.code).toBe(1)
    expect(link.stderr.trim()).toBe('nuib link: building for iOS needs macOS with Xcode, and this system is linux. On this system: nuib link --platform android')
    expect(existsSync(join(directory, '.nuib'))).toBe(false)
    // Without hosts, nuib dev android stops at "needs the native app" before starting any tool (adb).
    const android = nuibOnLinux(await project({ ios: true, android: true }), 'dev', 'android')
    expect(android.code).toBe(1)
    expect(android.stderr).toContain('nuib dev android needs the native app')
    expect(android.stderr).not.toContain('needs macOS')
  })
})
