import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// While <project>/.nuib/links.json records a link, `nuib package --variant release` and
// `nuib publish` exit non-zero, naming the host and how to clear it, before they touch anything.

const cli = join(import.meta.dir, '../src/cli.ts')

const link = {
  platform: 'ios',
  target: '/apps/native-ios',
  project: '/apps/native-ios/App.xcodeproj',
  file: '/apps/native-ios/App.xcodeproj/project.xcworkspace/contents.xcworkspacedata',
  created: true,
  artifact: '/react/.nuib/out-dev/ios/ShopReact',
  variant: 'dev',
}

async function linkedProject(): Promise<string> {
  const project = await mkdtemp(join(tmpdir(), 'nuib-refusal-'))
  await writeFile(join(project, 'package.json'), JSON.stringify({ name: 'shop', brownfield: { name: 'ShopReact', version: '1.0.0', ios: { minimum: '16.0' } } }))
  await mkdir(join(project, '.nuib/out'), { recursive: true })
  await writeFile(join(project, '.nuib/out/manifest.json'), '{"schema":"nuib.manifest/6"}')
  await writeFile(join(project, '.nuib/links.json'), JSON.stringify([link]))
  return project
}

function nuib(project: string, ...args: string[]) {
  return spawn([process.execPath, cli, ...args], project)
}

/** nuib run as on a Linux machine (process.platform is linux): a recorded link is refused there with the same message. */
function nuibOnLinux(project: string, ...args: string[]) {
  return spawn([process.execPath, '--preload', join(import.meta.dir, 'as-linux.ts'), cli, ...args], project)
}

function spawn(command: string[], project: string) {
  const result = Bun.spawnSync(command, { cwd: project, stdout: 'pipe', stderr: 'pipe' })
  return { code: result.exitCode, stderr: result.stderr.toString(), stdout: result.stdout.toString() }
}

const refusal = (command: string) =>
  `nuib: ${command} refuses while a link is recorded in .nuib/links.json: /apps/native-ios (ios, dev variant from /react/.nuib/out-dev/ios/ShopReact). ` +
  'A linked app builds from this machine\'s artifact, not from its published dependency, in every build type. ' +
  'Clear it with: nuib unlink /apps/native-ios (a link a nuib dev ios|android left behind is also cleared by the next nuib dev).'

describe('a recorded link refuses a release package and a publication', () => {
  test('nuib package --variant release exits 1 and names the host and the command that clears it', async () => {
    const project = await linkedProject()
    const result = nuib(project, 'package', '--variant', 'release')
    expect(result.code).toBe(1)
    expect(result.stderr.trim()).toBe(refusal('nuib package --variant release'))
    // Refused before anything was touched: the previous manifest is still there.
    expect(existsSync(join(project, '.nuib/out/manifest.json'))).toBe(true)
  })

  test('nuib package with the default variant (release) is refused the same way', async () => {
    const project = await linkedProject()
    const result = nuib(project, 'package')
    expect(result.code).toBe(1)
    expect(result.stderr.trim()).toBe(refusal('nuib package --variant release'))
  })

  test('on Linux, where this project could not be packaged for iOS, the link is still what is named first', async () => {
    const project = await linkedProject()
    for (const args of [['package'], ['package', '--variant', 'release']]) {
      const result = nuibOnLinux(project, ...args)
      expect(result.code).toBe(1)
      expect(result.stderr.trim()).toBe(refusal('nuib package --variant release'))
      expect(existsSync(join(project, '.nuib/out/manifest.json'))).toBe(true)
    }
    expect(nuibOnLinux(project, 'publish').stderr.trim()).toBe(refusal('nuib publish'))
  })

  test('nuib publish exits 1 with the same message', async () => {
    const project = await linkedProject()
    const result = nuib(project, 'publish')
    expect(result.code).toBe(1)
    expect(result.stderr.trim()).toBe(refusal('nuib publish'))
  })

  test('several links are all listed', async () => {
    const project = await linkedProject()
    const second = { ...link, platform: 'android', target: '/apps/native-android', project: '/apps/native-android', artifact: '/react/.nuib/out/android/maven', variant: 'release' }
    await writeFile(join(project, '.nuib/links.json'), JSON.stringify([link, second]))
    const result = nuib(project, 'publish')
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('while 2 links are recorded in .nuib/links.json: /apps/native-ios (ios, dev variant from /react/.nuib/out-dev/ios/ShopReact); /apps/native-android (android, release variant from /react/.nuib/out/android/maven).')
    expect(result.stderr).toContain('Clear them with: nuib unlink /apps/native-ios; nuib unlink /apps/native-android')
  })

  test('without a link, nuib publish goes on to its own checks as before', async () => {
    const project = await linkedProject()
    await writeFile(join(project, '.nuib/links.json'), '[]')
    const result = nuib(project, 'publish')
    expect(result.code).toBe(1)
    expect(result.stderr).not.toContain('refuses while')
  })
})
