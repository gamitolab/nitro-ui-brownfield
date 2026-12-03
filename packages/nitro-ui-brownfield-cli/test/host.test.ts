import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { androidHost, apkFromMetadata } from '../src/host/android'
import { appFromBuildSettings, hostCacheDirectory, iosHost, onlyScheme } from '../src/host/ios'

// The host tools of nuib dev ios|android with xcodebuild, simctl, Gradle and adb replaced by recorders.

describe('iOS host: scheme, app and bundle id come from the project', () => {
  test('the only scheme is used; none or several name hosts.ios.scheme', () => {
    expect(onlyScheme(JSON.stringify({ project: { schemes: ['Shop'] } }), '/a/Shop.xcodeproj', 'ShopReact')).toBe('Shop')
    // The artifact's own package scheme is not the project's (xcodebuild -list shows it once the package resolved).
    expect(onlyScheme(JSON.stringify({ project: { schemes: ['Shop', 'ShopReact'] } }), '/a/Shop.xcodeproj', 'ShopReact')).toBe('Shop')
    expect(() => onlyScheme(JSON.stringify({ project: { schemes: ['Shop', 'ShopTests'] } }), '/a/Shop.xcodeproj', 'ShopReact')).toThrow(
      '/a/Shop.xcodeproj has 2 schemes (Shop, ShopTests): name the one to build in brownfield.hosts.ios, for example "hosts": {"ios": {"path": "…", "scheme": "Shop"}}',
    )
    expect(() => onlyScheme(JSON.stringify({ project: { schemes: [] } }), '/a/Shop.xcodeproj', 'ShopReact')).toThrow('/a/Shop.xcodeproj has no scheme')
  })

  test('the app product and its bundle id are read from the build settings', () => {
    const settings = JSON.stringify([
      { buildSettings: { WRAPPER_EXTENSION: 'xctest', TARGET_BUILD_DIR: '/dd/x', WRAPPER_NAME: 'T.xctest', PRODUCT_BUNDLE_IDENTIFIER: 't' } },
      { buildSettings: { WRAPPER_EXTENSION: 'app', TARGET_BUILD_DIR: '/dd/Build/Products/Debug-iphonesimulator', WRAPPER_NAME: 'Shop.app', PRODUCT_BUNDLE_IDENTIFIER: 'dev.example.shop' } },
    ])
    expect(appFromBuildSettings(settings, 'Shop')).toEqual({ app: '/dd/Build/Products/Debug-iphonesimulator/Shop.app', appId: 'dev.example.shop' })
    expect(() => appFromBuildSettings('[]', 'Shop')).toThrow('The scheme Shop builds no app')
  })
})

// The host declares the artifact as a Swift package (what nuib link overrides).
const PBXPROJ = `
		A1 /* XCLocalSwiftPackageReference "../react/.nuib/out/ios/ShopReact" */ = {
			isa = XCLocalSwiftPackageReference;
			relativePath = ../react/.nuib/out/ios/ShopReact;
		};
`

async function iosProject() {
  const root = await mkdtemp(join(tmpdir(), 'nuib-host-ios-'))
  const react = join(root, 'react')
  await mkdir(join(root, 'ios-app', 'Shop.xcodeproj'), { recursive: true })
  await writeFile(join(root, 'ios-app', 'Shop.xcodeproj', 'project.pbxproj'), PBXPROJ)
  await mkdir(react, { recursive: true })
  const app = join(root, 'Shop.app')
  await mkdir(join(app, 'Frameworks', 'ShopReact.framework'), { recursive: true })
  await writeFile(join(app, 'Shop'), 'binary')
  return { root, react, app, xcodeproj: join(root, 'ios-app', 'Shop.xcodeproj') }
}

describe('the host is checked before nuib dev packages anything', () => {
  test('iOS: a shared scheme on disk is read without xcodebuild, so an unbuilt local package cannot stop it', async () => {
    const { react, xcodeproj } = await iosProject()
    await mkdir(join(xcodeproj, 'xcshareddata', 'xcschemes'), { recursive: true })
    await writeFile(join(xcodeproj, 'xcshareddata', 'xcschemes', 'Shop.xcscheme'), '<Scheme/>')
    const commands: string[][] = []
    const tools = iosHost(async (command) => {
      commands.push(command)
      throw new Error("xcodebuild -list exited with 74: the package at '…/.nuib/out/ios/ShopReact' cannot be accessed")
    })
    expect(await tools.prepare({ project: react, name: 'ShopReact', host: { path: '../ios-app' }, log: () => {} })).toEqual({ project: xcodeproj, scheme: 'Shop', configuration: 'Debug' })
    expect(commands).toEqual([])
  })

  test('iOS: without a shared scheme, -list runs before packaging; its failure names hosts.ios.scheme', async () => {
    const { react, xcodeproj } = await iosProject()
    const tools = iosHost(async (command) => {
      if (command[1] === '-list') throw new Error('xcodebuild -list exited with 74')
      return ''
    })
    await expect(tools.prepare({ project: react, name: 'ShopReact', host: { path: '../ios-app' }, log: () => {} })).rejects.toThrow(
      `Could not list the schemes of ${xcodeproj} (xcodebuild -list exited with 74): name the scheme in brownfield.hosts.ios, for example "hosts": {"ios": {"path": "…", "scheme": "App"}}`,
    )
    const listed = iosHost(async () => JSON.stringify({ project: { schemes: ['Shop', 'ShopReact'] } }))
    expect(await listed.prepare({ project: react, name: 'ShopReact', host: { path: '../ios-app' }, log: () => {} })).toEqual({ project: xcodeproj, scheme: 'Shop', configuration: 'Debug' })
  })

  test('iOS: a project that does not depend on the artifact stops before anything is built (as nuib link would after it)', async () => {
    const { react, xcodeproj } = await iosProject()
    await writeFile(join(xcodeproj, 'project.pbxproj'), '')
    const tools = iosHost(async () => JSON.stringify({ project: { schemes: ['Shop'] } }))
    await expect(tools.prepare({ project: react, name: 'ShopReact', host: { path: '../ios-app' }, log: () => {} })).rejects.toThrow(
      'Shop.xcodeproj has no Swift package dependency named ShopReact: add the published package to the app first, then link',
    )
  })

  test('iOS: a missing project, or several shared schemes, stop before anything is built', async () => {
    const { react, xcodeproj } = await iosProject()
    const tools = iosHost(async () => '')
    await expect(tools.prepare({ project: react, name: 'ShopReact', host: { path: '../nowhere' }, log: () => {} })).rejects.toThrow('No Xcode project at')
    await mkdir(join(xcodeproj, 'xcshareddata', 'xcschemes'), { recursive: true })
    for (const name of ['Shop', 'ShopTests']) await writeFile(join(xcodeproj, 'xcshareddata', 'xcschemes', `${name}.xcscheme`), '<Scheme/>')
    await expect(tools.prepare({ project: react, name: 'ShopReact', host: { path: '../ios-app' }, log: () => {} })).rejects.toThrow('has 2 schemes (Shop, ShopTests)')
  })

  test('Android: a missing Gradle build or wrapper stops before anything is built', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nuib-host-android-'))
    const react = join(root, 'react')
    const app = join(root, 'android-app')
    await mkdir(app, { recursive: true })
    await mkdir(react, { recursive: true })
    const builds: string[][] = []
    const tools = androidHost(async () => '', async (command) => void builds.push(command), 'adb')
    const request = { project: react, name: 'ShopReact', android: { group: 'dev.example', artifact: 'shop-react' }, host: { path: '../android-app' }, log: () => {} }
    await expect(tools.prepare(request)).rejects.toThrow('No Gradle settings file at')
    await writeFile(join(app, 'settings.gradle.kts'), '')
    await expect(tools.prepare(request)).rejects.toThrow(`No Gradle wrapper at ${join(app, 'gradlew')}`)
    await writeFile(join(app, 'gradlew'), '')
    // As nuib link checks after packaging: a build that does not declare the artifact.
    await expect(tools.prepare(request)).rejects.toThrow(`No build file under ${app} declares dev.example:shop-react: add the published dependency to the app first, then link`)
    await writeFile(join(app, 'build.gradle.kts'), 'dependencies { implementation("dev.example:shop-react:1.0.0") }')
    expect(await tools.prepare(request)).toEqual({ project: app, module: 'app' })
    expect(builds).toEqual([])
  })
})

describe('iOS host: build, install, launch', () => {
  test('builds through the project workspace for the device, and refuses an app without the dev variant', async () => {
    const { react, app, xcodeproj } = await iosProject()
    const commands: string[][] = []
    let variant = 'dev'
    const exec = async (command: string[]) => {
      commands.push(command)
      if (command[1] === '-list') return JSON.stringify({ project: { schemes: ['Shop'] } })
      if (command.includes('-showBuildSettings')) return JSON.stringify([{ buildSettings: { WRAPPER_EXTENSION: 'app', TARGET_BUILD_DIR: join(app, '..'), WRAPPER_NAME: 'Shop.app', PRODUCT_BUNDLE_IDENTIFIER: 'dev.example.shop' } }])
      if (command[0] === 'plutil') return `${variant}\n`
      return ''
    }
    const builds: string[][] = []
    const tools = iosHost(exec, async (command) => void builds.push(command))
    const prepare = { project: react, name: 'ShopReact', host: { path: '../ios-app' }, log: () => {} }
    const request = { ...prepare, plan: await tools.prepare(prepare), device: { id: 'SIM-1', name: 'NUIB Delivery' } }
    expect(await tools.build(request)).toEqual({ app, appId: 'dev.example.shop' })
    const derived = join(hostCacheDirectory(react, xcodeproj), 'dd')
    expect(builds).toEqual([
      ['xcodebuild', '-workspace', join(xcodeproj, 'project.xcworkspace'), '-scheme', 'Shop', '-configuration', 'Debug', '-destination', 'id=SIM-1', '-derivedDataPath', derived, 'CODE_SIGNING_ALLOWED=NO', 'build'],
    ])
    expect(commands.at(-1)).toEqual(['plutil', '-extract', 'NitroUIBrownfieldVariant', 'raw', join(app, 'Frameworks/ShopReact.framework/Info.plist')])

    variant = 'release'
    const release = { ...prepare, host: { path: '../ios-app', scheme: 'Shop', configuration: 'Release' } }
    await expect(tools.build({ ...request, ...release, plan: await tools.prepare(release) })).rejects.toThrow(
      `${app} embeds the release variant of ShopReact, not the dev one`,
    )
    expect(builds.at(-1)).toContain('Release')
  })

  test('installs once, reuses the same build on the same simulator, reinstalls a changed one; launch relaunches', async () => {
    const { react, app } = await iosProject()
    const commands: string[] = []
    const exec = async (command: string[]) => {
      commands.push(command.join(' '))
      return ''
    }
    const tools = iosHost(exec, async () => {})
    const request = { project: react, app, appId: 'dev.example.shop', device: { id: 'SIM-1', name: 'NUIB Delivery' }, log: () => {} }
    expect(await tools.install(request)).toBe('installed')
    expect(await tools.install(request)).toBe('reused')
    await writeFile(join(app, 'Shop'), 'binary 2')
    expect(await tools.install(request)).toBe('installed')
    expect(await tools.install({ ...request, device: { id: 'SIM-2', name: 'Other' } })).toBe('installed')
    expect(commands.filter((command) => command.startsWith('xcrun simctl install'))).toEqual([
      `xcrun simctl install SIM-1 ${app}`,
      `xcrun simctl install SIM-1 ${app}`,
      `xcrun simctl install SIM-2 ${app}`,
    ])
    commands.length = 0
    await tools.launch({ device: { id: 'SIM-1', name: 'NUIB Delivery' }, appId: 'dev.example.shop', log: () => {} })
    expect(commands).toEqual(['xcrun simctl terminate SIM-1 dev.example.shop', 'xcrun simctl launch SIM-1 dev.example.shop'])
  })
})

describe('Android host: build, install, forward, launch', () => {
  test('the APK and the application id come from output-metadata.json', () => {
    const metadata = JSON.stringify({ version: 3, applicationId: 'dev.example.shop', variantName: 'debug', elements: [{ type: 'SINGLE', outputFile: 'app-debug.apk' }] })
    expect(apkFromMetadata(metadata, '/a/app/build/outputs/apk/debug')).toEqual({ app: '/a/app/build/outputs/apk/debug/app-debug.apk', appId: 'dev.example.shop' })
    expect(() => apkFromMetadata('{"elements":[]}', '/o')).toThrow('/o/output-metadata.json does not name one APK and its application id')
  })

  test("builds :<module>:assembleDebug with the host's wrapper and refuses an APK without the dev variant", async () => {
    const root = await mkdtemp(join(tmpdir(), 'nuib-host-android-'))
    const react = join(root, 'react')
    const app = join(root, 'android-app')
    const outputs = join(app, 'shop', 'build', 'outputs', 'apk', 'debug')
    await mkdir(outputs, { recursive: true })
    await mkdir(react, { recursive: true })
    await writeFile(join(app, 'settings.gradle.kts'), '')
    await writeFile(join(app, 'gradlew'), '')
    await writeFile(join(app, 'build.gradle.kts'), 'implementation("dev.example:shop-react:1.0.0")')
    await writeFile(join(outputs, 'output-metadata.json'), JSON.stringify({ applicationId: 'dev.example.shop', elements: [{ outputFile: 'shop-debug.apk' }] }))
    let variant = 'dev\n'
    const builds: string[][] = []
    const tools = androidHost(async () => variant, async (command) => void builds.push(command), 'adb')
    const prepare = { project: react, name: 'ShopReact', android: { group: 'dev.example', artifact: 'shop-react' }, host: { path: '../android-app', module: 'shop' }, log: () => {} }
    const request = { ...prepare, plan: await tools.prepare(prepare), device: { id: 'emulator-5554', name: 'emulator-5554' } }
    expect(await tools.build(request)).toEqual({ app: join(outputs, 'shop-debug.apk'), appId: 'dev.example.shop' })
    expect(builds).toEqual([[join(app, 'gradlew'), '-p', app, '--console=plain', ':shop:assembleDebug']])
    variant = 'release\n'
    await expect(tools.build(request)).rejects.toThrow(`${join(outputs, 'shop-debug.apk')} carries the release variant, not the dev one`)
  })

  test('install reuses the installed APK when it is the same; forward reverses the port; launch restarts the launcher activity', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nuib-host-android-'))
    const apk = join(root, 'app-debug.apk')
    await writeFile(apk, 'apk')
    const commands: string[] = []
    const exec = async (command: string[]) => {
      const line = command.join(' ')
      commands.push(line)
      if (line.endsWith('pm path dev.example.shop')) return 'package:/data/app/base.apk\n'
      if (line.includes('resolve-activity')) return 'priority=0\ndev.example.shop/.MainActivity\n'
      return ''
    }
    const tools = androidHost(exec, async () => {}, 'adb')
    const device = { id: 'emulator-5554', name: 'emulator-5554' }
    const request = { project: root, app: apk, appId: 'dev.example.shop', device, log: () => {} }
    expect(await tools.install(request)).toBe('installed')
    expect(await tools.install(request)).toBe('reused')
    await tools.forward({ device, port: 8092, log: () => {} })
    await tools.launch({ device, appId: 'dev.example.shop', log: () => {} })
    expect(commands.filter((line) => !line.includes('pm path'))).toEqual([
      `adb -s emulator-5554 install -r ${apk}`,
      'adb -s emulator-5554 reverse tcp:8092 tcp:8092',
      'adb -s emulator-5554 shell am force-stop dev.example.shop',
      'adb -s emulator-5554 shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER dev.example.shop',
      'adb -s emulator-5554 shell am start -n dev.example.shop/.MainActivity',
    ])
  })
})
