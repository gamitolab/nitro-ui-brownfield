import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { run } from '../../src/process'
import { buildViewerData } from '../../src/viewer'
import { androidApplicationId, androidViewer, artifactSource, defaultDebugKeystore, renderProject } from '../../src/viewer/android'
import { viewerInputs } from '../../src/viewer/cache'
import { contract } from './fixture'

/** A manifest as `nuib package --variant dev --platform android` writes it (only the fields the viewer reads). */
function androidManifest(overrides: { engine?: string; facade?: string } = {}) {
  return {
    schema: 'nuib.manifest/6',
    artifact: { name: 'ShopReact', version: '1.2.0', variant: 'dev' as const },
    hashes: {
      contract: 'c'.repeat(64),
      android: { engine: overrides.engine ?? 'e'.repeat(64), framework: 'f'.repeat(64), facade: overrides.facade ?? 'a'.repeat(64) },
    },
    contract,
    platforms: {
      android: {
        minSdk: 26,
        coordinate: 'dev.example:shop-react:1.2.0',
        package: 'dev.example.shopreact',
        repository: 'android/maven',
        aar: 1,
        abis: {},
      },
    },
  }
}

const manifest = androidManifest()
const inputs = viewerInputs('android', manifest, 't'.repeat(64))
const data = buildViewerData(manifest, {}, [])

describe('Android viewer template', () => {
  test('rendering writes the only project-specific parts: viewer.properties, Artifact.kt and viewer.json', async () => {
    const directory = join(await mkdtemp(join(tmpdir(), 'nuib-viewer-render-')), 'project')
    await renderProject(directory, '/p/.nuib/viewer/android/artifact/android/maven', manifest, inputs, data)
    const properties = await readFile(join(directory, 'viewer.properties'), 'utf8')
    expect(properties).toContain('repository=/p/.nuib/viewer/android/artifact/android/maven\n')
    expect(properties).toContain('group=dev.example\n')
    expect(properties).toContain('artifact=shop-react\n')
    expect(properties).toContain('coordinate=dev.example\\:shop-react\\:1.2.0\n')
    expect(properties).toContain('applicationId=dev.nitroui.brownfield.delivery.viewer.shopreact\n')
    expect(properties).toContain('minSdk=26\n')
    const source = await readFile(join(directory, 'app/src/generated/java/dev/nitroui/brownfield/viewer/artifact/Artifact.kt'), 'utf8')
    expect(source).toContain('import dev.example.shopreact.ShopReact')
    expect(source).toContain('ShopReact.surfaces.map { it.surfaceName }')
    expect(source).toContain('ShopReact.start(application, policy)')
    expect(JSON.parse(await readFile(join(directory, 'app/src/main/assets/viewer.json'), 'utf8')).schema).toBe('nuib.viewer/1')
    expect(existsSync(join(directory, 'gradlew'))).toBe(true)
    // No keystore travels with the template: the app is signed with the Android SDK's default debug key.
    expect(existsSync(join(directory, 'app/debug.keystore'))).toBe(false)
    expect(await readFile(join(directory, 'app/build.gradle.kts'), 'utf8')).not.toContain('signingConfigs')
  })

  test('the generated source names the artifact only through its public entry object', () => {
    const source = artifactSource('HostUI', 'dev.nitroui.brownfield.delivery.hostui')
    expect(source).toContain('package dev.nitroui.brownfield.viewer.artifact')
    expect(source).toContain('const val NAME = "HostUI"')
    expect(source).not.toContain('nitroui.brownfield.internal')
  })

  test('the app template names no project: no artifact package, no surface (the instrumented tests target a rendered project)', async () => {
    const template = join(import.meta.dir, '../../viewer/android')
    const files = ['app/src/main/**/*.kt', 'app/src/main/**/*.xml', '*.kts', 'app/*.kts'].flatMap((pattern) => Array.from(new Bun.Glob(pattern).scanSync(template)))
    expect(files.length).toBeGreaterThan(8)
    for (const file of files) {
      const text = await readFile(join(template, file), 'utf8')
      expect({ file, hit: /HostUI|ShopReact|hostui|dev\.nitroui\.brownfield\.delivery\.|com\.example/.test(text) }).toEqual({ file, hit: false })
    }
  })

  test('the application id is the shared viewer id made valid for Android (no hyphen, no leading digit in a segment)', () => {
    expect(androidApplicationId('dev.nitroui.brownfield.delivery.viewer.shopreact')).toBe('dev.nitroui.brownfield.delivery.viewer.shopreact')
    expect(androidApplicationId('dev.nitroui.brownfield.delivery.viewer.shop-react')).toBe('dev.nitroui.brownfield.delivery.viewer.shop_react')
    expect(androidApplicationId('dev.nitroui.brownfield.delivery.viewer.2shop')).toBe('dev.nitroui.brownfield.delivery.viewer.v2shop')
  })
})

describe('Android viewer: device, stage and open', () => {
  test('choosing the emulator: errors name --device, the option of nuib dev android --viewer', async () => {
    const viewer = (output: string) => androidViewer(async () => output, { adb: 'adb' })
    expect(await viewer('List of devices attached\nemulator-5582\tdevice\n').pickDevice({})).toBe('emulator-5582')
    const two = 'List of devices attached\nemulator-5580\tdevice\nemulator-5582\tdevice\n'
    expect(await viewer(two).pickDevice({ requested: 'emulator-5582' })).toBe('emulator-5582')
    await expect(viewer(two).pickDevice({})).rejects.toThrow('2 Android devices are connected (emulator-5580, emulator-5582): pass --device <serial>')
    await expect(viewer('List of devices attached\n').pickDevice({})).rejects.toThrow(
      'No Android device is connected: start an emulator, then run the command again',
    )
  })

  test('stage copies the cached APK, puts in the AAR content and native libraries and viewer.json, aligns and signs it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nuib-viewer-stage-'))
    // A cached APK with the content and libraries of the AAR it was built with.
    const old = join(root, 'old')
    await mkdir(join(old, 'assets'), { recursive: true })
    await mkdir(join(old, 'lib/arm64-v8a'), { recursive: true })
    await writeFile(join(old, 'classes.dex'), 'dex')
    await writeFile(join(old, 'assets/main.js'), 'old content')
    await writeFile(join(old, 'assets/viewer.json'), '{}')
    await writeFile(join(old, 'lib/arm64-v8a/libNitroUIRuntime.so'), 'old engine')
    const entry = join(root, 'entry')
    await mkdir(entry)
    const app = join(entry, 'Viewer.apk')
    await run(['sh', '-c', 'cd "$1" && zip -q -r "$2" .', 'sh', old, app])
    // The current AAR in the local repository.
    const repository = join(root, 'maven')
    const aarDirectory = join(repository, 'dev/example/shop-react/1.2.0')
    const aarFiles = join(root, 'aar')
    await mkdir(join(aarFiles, 'assets/nitro-ui-brownfield'), { recursive: true })
    await mkdir(join(aarFiles, 'jni/arm64-v8a'), { recursive: true })
    await writeFile(join(aarFiles, 'classes.jar'), 'jar')
    await writeFile(join(aarFiles, 'assets/main.js'), 'new content')
    await writeFile(join(aarFiles, 'assets/nitro-ui-brownfield/variant'), 'dev')
    await writeFile(join(aarFiles, 'jni/arm64-v8a/libNitroUIRuntime.so'), 'new engine')
    await mkdir(aarDirectory, { recursive: true })
    await run(['sh', '-c', 'cd "$1" && zip -q -r "$2" .', 'sh', aarFiles, join(aarDirectory, 'shop-react-1.2.0.aar')])

    const commands: string[][] = []
    const viewer = androidViewer(
      async (command) => {
        commands.push(command)
        if (command[0] === 'zipalign') {
          await cp(command.at(-2)!, command.at(-1)!)
          return ''
        }
        if (command[0] === 'apksigner') return ''
        return run(command)
      },
      { adb: 'adb', buildTools: '', debugKeystore: '/fake-home/.android/debug.keystore' },
    )
    const staged = await viewer.stage({ entry, app, artifact: repository, manifest, data, log: () => {} })
    const read = (apk: string, name: string) => run(['unzip', '-p', apk, name])
    expect(await read(staged, 'assets/main.js')).toBe('new content')
    expect(await read(staged, 'assets/nitro-ui-brownfield/variant')).toBe('dev')
    expect(await read(staged, 'lib/arm64-v8a/libNitroUIRuntime.so')).toBe('new engine')
    expect(await read(staged, 'classes.dex')).toBe('dex')
    expect(JSON.parse(await read(staged, 'assets/viewer.json')).surfaces).toHaveLength(2)
    expect(await read(app, 'assets/main.js')).toBe('old content')
    // The native libraries go in stored (uncompressed), as the Android Gradle plugin packages them.
    expect(await run(['unzip', '-v', staged, 'lib/arm64-v8a/libNitroUIRuntime.so'])).toContain(' Stored ')
    const tools = commands.filter((command) => command[0] === 'zipalign' || command[0] === 'apksigner').map((command) => command.slice(0, 2).join(' '))
    expect(tools).toEqual(['zipalign -P', 'apksigner sign'])
    const signing = commands.find((command) => command[0] === 'apksigner')!
    // Re-signed with the same default debug key Gradle signed the build with, so the copy installs over it.
    expect(signing.slice(2, 10)).toEqual(['--ks', '/fake-home/.android/debug.keystore', '--ks-pass', 'pass:android', '--key-pass', 'pass:android', '--ks-key-alias', 'androiddebugkey'])
  })

  test('the default debug key is where the Android Gradle plugin keeps it', () => {
    expect(defaultDebugKeystore({ ANDROID_USER_HOME: '/sdk-user' }, '/fake-home')).toBe('/sdk-user/debug.keystore')
    expect(defaultDebugKeystore({}, '/fake-home')).toBe('/fake-home/.android/debug.keystore')
  })

  test('open installs on the chosen emulator, pairs the viewer with run-as and restarts it', async () => {
    const commands: string[][] = []
    const viewer = androidViewer(
      async (command) => {
        commands.push(command)
        const line = command.join(' ')
        if (line === 'adb devices') return 'List of devices attached\nemulator-5580\tdevice\nemulator-5582\tdevice\n'
        if (line.includes('pm list packages')) return 'dev.example.shop dev\ndev.nitroui.brownfield.delivery.viewer.shopreact dev\n'
        if (line.includes('resolve-activity')) return 'priority=0\ndev.nitroui.brownfield.delivery.viewer.shopreact/dev.nitroui.brownfield.viewer.SurfaceListActivity\n'
        return ''
      },
      { adb: 'adb' },
    )
    const lines: string[] = []
    const result = await viewer.open({ app: '/staged/Viewer.apk', bundleId: 'dev.nitroui.brownfield.delivery.viewer.shopreact', name: 'ShopReact', url: 'http://localhost:8091', device: 'emulator-5582', log: (line) => lines.push(line) })
    expect(result).toEqual({ device: 'emulator-5582' })
    expect(commands[0]).toEqual(['adb', '-s', 'emulator-5582', 'install', '-r', '/staged/Viewer.apk'])
    expect(commands).toContainEqual(['adb', '-s', 'emulator-5582', 'reverse', 'tcp:8091', 'tcp:8091'])
    expect(commands).toContainEqual([
      'adb', '-s', 'emulator-5582', 'shell', 'run-as', 'dev.nitroui.brownfield.delivery.viewer.shopreact', 'sh', '-c', "'mkdir -p files && echo http://localhost:8091 > files/dev-server'",
    ])
    expect(commands.at(-1)).toEqual(['adb', '-s', 'emulator-5582', 'shell', 'am', 'start', '-n', 'dev.nitroui.brownfield.delivery.viewer.shopreact/dev.nitroui.brownfield.viewer.SurfaceListActivity'])
    expect(lines.some((line) => line.includes('installed the viewer dev.nitroui.brownfield.delivery.viewer.shopreact on emulator-5582'))).toBe(true)
  })

  test('open reinstalls when the installed viewer was signed with another key', async () => {
    const commands: string[][] = []
    let installs = 0
    const viewer = androidViewer(
      async (command) => {
        commands.push(command)
        const line = command.join(' ')
        if (line.includes(' install -r ') && installs++ === 0) throw new Error('adb: failed to install: Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: signatures do not match]')
        if (line === 'adb devices') return 'List of devices attached\nemulator-5582\tdevice\n'
        if (line.includes('pm list packages')) return 'dev.nitroui.brownfield.delivery.viewer.shopreact dev\n'
        return ''
      },
      { adb: 'adb' },
    )
    await viewer.open({ app: '/staged/Viewer.apk', bundleId: 'dev.nitroui.brownfield.delivery.viewer.shopreact', name: 'ShopReact', url: 'http://localhost:8091', device: 'emulator-5582', log: () => {} })
    expect(commands.slice(0, 3).map((command) => command.slice(3).join(' '))).toEqual([
      'install -r /staged/Viewer.apk',
      'uninstall dev.nitroui.brownfield.delivery.viewer.shopreact',
      'install -r /staged/Viewer.apk',
    ])
  })

  test('the replacement is announced as a warning before the uninstall, naming the likely cause', async () => {
    const events: string[] = []
    let installs = 0
    const viewer = androidViewer(
      async (command) => {
        const line = command.join(' ')
        events.push(`exec ${command.slice(3).join(' ')}`)
        if (line.includes(' install -r ') && installs++ === 0) throw new Error('adb: failed to install: Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: signatures do not match]')
        if (line === 'adb devices') return 'List of devices attached\nemulator-5582\tdevice\n'
        if (line.includes('pm list packages')) return 'dev.nitroui.brownfield.delivery.viewer.shopreact dev\n'
        return ''
      },
      { adb: 'adb' },
    )
    await viewer.open({ app: '/staged/Viewer.apk', bundleId: 'dev.nitroui.brownfield.delivery.viewer.shopreact', name: 'ShopReact', url: 'http://localhost:8091', device: 'emulator-5582', log: (line) => events.push(`log ${line}`) })
    const warning = events.findIndex((event) => event.startsWith('log nuib dev: warning: '))
    expect(warning).toBeGreaterThan(-1)
    expect(warning).toBeLessThan(events.indexOf('exec uninstall dev.nitroui.brownfield.delivery.viewer.shopreact'))
    expect(events[warning]).toBe(
      'log nuib dev: warning: dev.nitroui.brownfield.delivery.viewer.shopreact on emulator-5582 is signed by another build (a viewer of another checkout or project whose brownfield.name is also ShopReact, or one installed by hand); uninstalling it, with its data, to install this one',
    )
  })
})
