import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { macOSRefusal } from '../src/runtime'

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

/** The line nuib prints on Linux when a command would build for iOS. */
const onLinux = (label: string, instead?: string) =>
  `nuib: ${label} builds for iOS, which needs macOS with Xcode; this system is linux${instead === undefined ? '' : `. On this system: ${instead}`}`

const LINK = {
  platform: 'ios',
  target: '/apps/native-ios',
  project: '/apps/native-ios/App.xcodeproj',
  file: '/apps/native-ios/App.xcodeproj/project.xcworkspace/contents.xcworkspacedata',
  created: true,
  artifact: '/react/.nuib/out-dev/ios/ShopReact',
  variant: 'dev',
}

describe('building for iOS needs macOS', () => {
  test('the refusal is one line, and only off macOS and only for iOS', () => {
    expect(macOSRefusal('nuib package', ['ios', 'android'], 'nuib package --platform android', 'linux')).toBe(
      'nuib package builds for iOS, which needs macOS with Xcode; this system is linux. On this system: nuib package --platform android',
    )
    expect(macOSRefusal('nuib package', ['ios'], undefined, 'win32')).toBe('nuib package builds for iOS, which needs macOS with Xcode; this system is win32')
    expect(macOSRefusal('nuib package', ['ios'], undefined, 'darwin')).toBeUndefined()
    expect(macOSRefusal('nuib package', ['android'], undefined, 'linux')).toBeUndefined()
  })

  test('nuib package on Linux with both platforms configured refuses in one line, names --platform android, and writes nothing', async () => {
    const directory = await project({ ios: true, android: true })
    for (const args of [['package'], ['package', '--platform', 'all'], ['package', '--plan']]) {
      const result = nuibOnLinux(directory, ...args)
      expect(result.code).toBe(1)
      expect(result.stderr.trim()).toBe(onLinux('nuib package', 'nuib package --platform android'))
      expect(existsSync(join(directory, '.nuib'))).toBe(false)
    }
  })

  test('nuib package --platform ios on Linux names --platform android when Android is configured; an iOS-only project gets no alternative', async () => {
    const both = await project({ ios: true, android: true })
    expect(nuibOnLinux(both, 'package', '--platform', 'ios').stderr.trim()).toBe(onLinux('nuib package', 'nuib package --platform android'))
    const ios = await project({ ios: true })
    const result = nuibOnLinux(ios, 'package')
    expect(result.code).toBe(1)
    expect(result.stderr.trim()).toBe(onLinux('nuib package'))
    expect(existsSync(join(ios, '.nuib'))).toBe(false)
  })

  test('the Android half passes the check on Linux (it then needs the project\'s packages, absent here)', async () => {
    const directory = await project({ ios: true, android: true })
    const result = nuibOnLinux(directory, 'package', '--platform', 'android')
    expect(result.stderr).not.toContain('needs macOS')
  })

  test('nuib dev ios, nuib dev ios --viewer and nuib link for iOS refuse on Linux before any work; nuib dev android does not', async () => {
    const directory = await project({ ios: true, android: true }, true)
    const dev = nuibOnLinux(directory, 'dev', 'ios')
    expect(dev.code).toBe(1)
    expect(dev.stderr.trim()).toBe(onLinux('nuib dev ios', 'nuib dev (the dev server) and nuib dev android'))
    const viewer = nuibOnLinux(directory, 'dev', 'ios', '--viewer')
    expect(viewer.code).toBe(1)
    expect(viewer.stderr.trim()).toBe(onLinux('nuib dev ios --viewer', 'nuib dev (the dev server) and nuib dev android --viewer'))
    const link = nuibOnLinux(directory, 'link', '../ios-app')
    expect(link.code).toBe(1)
    expect(link.stderr.trim()).toBe(onLinux('nuib link', 'nuib link --platform android'))
    expect(existsSync(join(directory, '.nuib/out'))).toBe(false)
    // Without hosts, nuib dev android stops at "needs the native app" before starting any tool (adb).
    const android = nuibOnLinux(await project({ ios: true, android: true }), 'dev', 'android')
    expect(android.code).toBe(1)
    expect(android.stderr).toContain('nuib dev android needs the native app')
    expect(android.stderr).not.toContain('needs macOS')
  })
})

/*
 * A refusal about the project (its configuration, its arguments, a recorded link, missing hosts) is the same on every
 * system and says what to change in the project; the machine refusal comes after them, where the iOS work would start.
 * Each case: the message on Linux is the one a Mac prints.
 */
describe('on Linux, a refusal about the project comes before the refusal about the machine', () => {
  test('--help is printed, and a bad argument is named', async () => {
    const directory = await project({ ios: true, android: true }, true)
    for (const command of ['package', 'dev', 'link']) {
      const help = nuibOnLinux(directory, command, '--help')
      expect(help.code).toBe(0)
      expect(help.stderr).toBe('')
    }
    expect(nuibOnLinux(directory, 'package', '--platform', 'tv').stderr.trim()).toBe('nuib: --platform must be ios, android or all, got "tv"')
    expect(nuibOnLinux(directory, 'dev', 'ios', 'android').stderr.trim()).toStartWith('nuib: nuib dev takes one platform')
  })

  test('a configuration error is named, not the machine', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'nuib-host-system-'))
    await writeFile(join(directory, 'package.json'), JSON.stringify({ name: 'app' }))
    for (const args of [['package'], ['package', '--platform', 'ios'], ['link', '../ios-app'], ['dev', 'ios']]) {
      const result = nuibOnLinux(directory, ...args)
      expect(result.code).toBe(1)
      expect(result.stderr).not.toContain('needs macOS')
      expect(result.stderr).toContain('brownfield')
    }
  })

  test('a recorded link refuses a release package, with or without --plan, before the machine is named', async () => {
    const directory = await project({ ios: true, android: true })
    await mkdir(join(directory, '.nuib'), { recursive: true })
    await writeFile(join(directory, '.nuib/links.json'), JSON.stringify([LINK]))
    for (const args of [['package'], ['package', '--variant', 'release'], ['package', '--plan'], ['package', '--platform', 'ios']]) {
      const result = nuibOnLinux(directory, ...args)
      expect(result.code).toBe(1)
      expect(result.stderr.trim()).toStartWith('nuib: nuib package --variant release refuses while a link is recorded in .nuib/links.json')
    }
  })

  test('--cache-dir inside --out is named before the machine', async () => {
    const directory = await project({ ios: true })
    const result = nuibOnLinux(directory, 'package', '--out', 'o', '--cache-dir', 'o/cache')
    expect(result.code).toBe(1)
    expect(result.stderr.trim()).toBe('nuib: --cache-dir must be outside --out')
  })

  test('nuib dev ios without hosts names the missing host app, not the machine', async () => {
    const directory = await project({ ios: true, android: true })
    const result = nuibOnLinux(directory, 'dev', 'ios')
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('nuib dev ios needs the native app')
    expect(result.stderr).not.toContain('needs macOS')
  })
})
