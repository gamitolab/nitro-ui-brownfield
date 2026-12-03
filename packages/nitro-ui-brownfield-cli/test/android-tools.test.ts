import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  androidPairingFile,
  androidTools,
  findGradleSettings,
  initScript,
  linkScriptFile,
  pickAndroidApp,
  pickAndroidDevice,
  readCoordinates,
} from '../src/platform/android'

const devices = (lines: string[]) => `List of devices attached\n${lines.join('\n')}\n\n`

describe('Android pairing (the viewer): device and app', () => {
  test('the one connected device is used; --device picks one of several by serial', () => {
    expect(pickAndroidDevice(devices(['emulator-5580\tdevice']), undefined)).toBe('emulator-5580')
    const two = devices(['emulator-5580\tdevice', 'R58M12345\tdevice', 'emulator-5554\toffline'])
    expect(pickAndroidDevice(two, 'R58M12345')).toBe('R58M12345')
    expect(() => pickAndroidDevice(two, undefined)).toThrow('2 Android devices are connected (emulator-5580, R58M12345): pass --device <serial>')
    expect(() => pickAndroidDevice(two, 'emulator-5554')).toThrow('No connected Android device is "emulator-5554" (connected: emulator-5580, R58M12345)')
    expect(() => pickAndroidDevice(devices([]), undefined)).toThrow('No Android device is connected: start an emulator, then run the command again')
  })

  const apps = [
    { appId: 'dev.example.shop', variant: 'dev' as const },
    { appId: 'dev.example.other', variant: 'release' as const },
  ]

  test('the one app that embeds the dev variant is picked without --app', () => {
    expect(pickAndroidApp(apps, undefined, 'ShopReact')).toBe('dev.example.shop')
  })

  test('an app with the release variant is refused: the release AAR never reads a pairing', () => {
    expect(() => pickAndroidApp(apps, 'dev.example.other', 'ShopReact')).toThrow(
      'dev.example.other embeds the release variant of ShopReact, which never reads a pairing. Link the dev variant (nuib link --dev --platform android <app>), rebuild and install the app, then attach again.',
    )
    expect(() => pickAndroidApp([apps[1]!], undefined, 'ShopReact')).toThrow('dev.example.other embeds the release variant of ShopReact')
  })

  test('the viewer (it embeds the dev variant too) is left out without --app, as on iOS; --app still pairs it', () => {
    const viewer = { appId: 'dev.nitroui.brownfield.delivery.viewer.shopreact', variant: 'dev' as const }
    expect(pickAndroidApp([...apps, viewer], undefined, 'ShopReact')).toBe('dev.example.shop')
    expect(() => pickAndroidApp([viewer], undefined, 'ShopReact')).toThrow(
      'No app on this device embeds ShopReact (the viewer dev.nitroui.brownfield.delivery.viewer.shopreact is left out; pass --app to pair it): build and install the app first',
    )
    expect(pickAndroidApp([viewer], 'dev.nitroui.brownfield.delivery.viewer.shopreact', 'ShopReact')).toBe('dev.nitroui.brownfield.delivery.viewer.shopreact')
  })

  test('no app, several apps, or an unknown --app are errors that name the apps', () => {
    expect(() => pickAndroidApp([], undefined, 'ShopReact')).toThrow('No app on this device embeds ShopReact: build and install the app first')
    const two = [apps[0]!, { appId: 'dev.example.shop2', variant: 'dev' as const }]
    expect(() => pickAndroidApp(two, undefined, 'ShopReact')).toThrow('2 apps embed the dev variant of ShopReact (dev.example.shop, dev.example.shop2): pass --app <application id>')
    expect(() => pickAndroidApp(apps, 'dev.example.none', 'ShopReact')).toThrow('dev.example.none is not installed on this device or does not embed ShopReact')
  })

  test('the pairing is files/dev-server in the app data, where the library reads it', () => {
    expect(androidPairingFile('dev.example.shop')).toBe('/data/data/dev.example.shop/files/dev-server')
  })
})

/** A fake adb: answers by command line, records every command. */
function fakeAdb(answers: Record<string, string | Error>) {
  const commands: string[] = []
  const exec = async (command: string[]) => {
    const line = command.join(' ')
    commands.push(line)
    for (const [prefix, answer] of Object.entries(answers)) {
      if (line.startsWith(prefix)) {
        if (answer instanceof Error) throw answer
        return answer
      }
    }
    return ''
  }
  return { exec, commands }
}

const adb = '/sdk/platform-tools/adb'
const listing = 'dev.example.shop dev\ndev.example.other release\n'

describe('Android pairing (the viewer): what it runs', () => {
  test('reverses the port, writes the pairing with run-as, and restarts the app', async () => {
    const { exec, commands } = fakeAdb({
      [`${adb} devices`]: devices(['emulator-5580\tdevice']),
      [`${adb} -s emulator-5580 shell for p in`]: listing,
      [`${adb} -s emulator-5580 shell cmd package resolve-activity`]: 'priority=0\ndev.example.shop/com.example.MainActivity\n',
    })
    const log: string[] = []
    const result = await androidTools(exec, { adb }).attach({ name: 'ShopReact', url: 'http://localhost:8091', log: (line) => log.push(line) })
    expect(result).toEqual({ device: 'emulator-5580', app: 'dev.example.shop', pairing: '/data/data/dev.example.shop/files/dev-server' })
    expect(commands.slice(2)).toEqual([
      `${adb} -s emulator-5580 shell run-as dev.example.shop true`,
      `${adb} -s emulator-5580 reverse tcp:8091 tcp:8091`,
      `${adb} -s emulator-5580 shell run-as dev.example.shop sh -c 'mkdir -p files && echo http://localhost:8091 > files/dev-server'`,
      `${adb} -s emulator-5580 shell am force-stop dev.example.shop`,
      `${adb} -s emulator-5580 shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER dev.example.shop`,
      `${adb} -s emulator-5580 shell am start -n dev.example.shop/com.example.MainActivity`,
    ])
    expect(log[0]).toBe('reversed tcp:8091 on emulator-5580 to this computer')
    expect(log[1]).toBe('paired dev.example.shop on emulator-5580 with http://localhost:8091: wrote /data/data/dev.example.shop/files/dev-server')
  })

  test('a URL that is not localhost is written as is, without adb reverse', async () => {
    const { exec, commands } = fakeAdb({
      [`${adb} devices`]: devices(['R58M12345\tdevice']),
      [`${adb} -s R58M12345 shell for p in`]: listing,
    })
    await androidTools(exec, { adb }).attach({ name: 'ShopReact', url: 'http://192.168.1.20:8091', log: () => {} })
    expect(commands.some((line) => line.includes(' reverse '))).toBe(false)
    expect(commands).toContain(`${adb} -s R58M12345 shell run-as dev.example.shop sh -c 'mkdir -p files && echo http://192.168.1.20:8091 > files/dev-server'`)
  })

  test('an app that is not debuggable is refused, because run-as cannot write its data', async () => {
    const { exec } = fakeAdb({
      [`${adb} devices`]: devices(['emulator-5580\tdevice']),
      [`${adb} -s emulator-5580 shell for p in`]: listing,
      [`${adb} -s emulator-5580 shell run-as dev.example.shop true`]: new Error('run-as: package not debuggable: dev.example.shop'),
    })
    await expect(androidTools(exec, { adb }).attach({ name: 'ShopReact', url: 'http://localhost:8091', log: () => {} })).rejects.toThrow(
      'dev.example.shop is not debuggable, so nuib dev cannot write its pairing (adb run-as): install a debuggable build of the app',
    )
  })

  test('a URL with characters the device shell would read is refused', async () => {
    const { exec } = fakeAdb({ [`${adb} devices`]: devices(['emulator-5580\tdevice']), [`${adb} -s emulator-5580 shell for p in`]: listing })
    await expect(androidTools(exec, { adb }).attach({ name: 'ShopReact', url: "http://localhost:8091/'x", log: () => {} })).rejects.toThrow(
      "The dev server URL http://localhost:8091/'x has characters nuib dev does not pass to the device shell",
    )
  })

  test('--unpair removes the pairing and restarts the app', async () => {
    const { exec, commands } = fakeAdb({
      [`${adb} devices`]: devices(['emulator-5580\tdevice']),
      [`${adb} -s emulator-5580 shell for p in`]: listing,
      [`${adb} -s emulator-5580 shell cmd package resolve-activity`]: 'dev.example.shop/com.example.MainActivity\n',
    })
    const log: string[] = []
    await androidTools(exec, { adb }).detach({ name: 'ShopReact', log: (line) => log.push(line) })
    expect(commands).toContain(`${adb} -s emulator-5580 shell run-as dev.example.shop rm -f files/dev-server`)
    expect(commands.at(-1)).toBe(`${adb} -s emulator-5580 shell am start -n dev.example.shop/com.example.MainActivity`)
    expect(log[0]).toBe('unpaired dev.example.shop on emulator-5580: removed /data/data/dev.example.shop/files/dev-server')
  })

  test('the app listing reads the variant asset each installed app carries, with one adb call', async () => {
    const { exec, commands } = fakeAdb({ [`${adb} devices`]: devices(['emulator-5580\tdevice']), [`${adb} -s emulator-5580 shell for p in`]: listing })
    await androidTools(exec, { adb }).detach({ name: 'ShopReact', log: () => {} })
    expect(commands[1]).toContain('unzip -p "$a" assets/nitro-ui-brownfield/variant')
  })
})

describe('nuib link on Android', () => {
  async function fixture() {
    const root = await mkdtemp(join(tmpdir(), 'nuib-link-android-'))
    const app = join(root, 'shop-app')
    await mkdir(join(app, 'android/app'), { recursive: true })
    await writeFile(join(app, 'android/settings.gradle.kts'), 'rootProject.name = "Shop"\ninclude(":app")\n')
    await writeFile(join(app, 'android/app/build.gradle.kts'), 'dependencies {\n  implementation("dev.example:shop-react:1.2.3")\n}\n')
    const repository = join(root, 'out-dev/android/maven')
    await mkdir(join(repository, 'dev/example/shop-react/1.2.3'), { recursive: true })
    await writeFile(join(repository, 'dev/example/shop-react/1.2.3/shop-react-1.2.3.pom'), '<project/>')
    const home = join(root, 'gradle-home')
    return { root, app, repository, home }
  }

  test('reads the one coordinate a local repository holds', async () => {
    const { root, repository } = await fixture()
    try {
      expect(await readCoordinates(repository)).toEqual({ group: 'dev.example', artifact: 'shop-react', version: '1.2.3' })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('finds the Gradle settings of an app directory (the directory itself or one level below)', async () => {
    const { root, app } = await fixture()
    try {
      expect(await findGradleSettings(app)).toBe(join(app, 'android'))
      expect(await findGradleSettings(join(app, 'android'))).toBe(join(app, 'android'))
      await expect(findGradleSettings(root)).rejects.toThrow(`No Gradle settings file at ${root}`)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('the init script applies to that one build only, and resolves only the artifact from the local repository', () => {
    const script = initScript({ settings: '/apps/shop/android', repository: '/react/.nuib/out-dev/android/maven', group: 'dev.example', artifact: 'shop-react', variant: 'dev' })
    expect(script).toContain("def linkedRoot = new File('/apps/shop/android').canonicalFile")
    expect(script).toContain('if (settings.rootDir.canonicalFile != linkedRoot) return')
    expect(script).toContain("url = uri('/react/.nuib/out-dev/android/maven')")
    expect(script).toContain("filter { includeModule('dev.example', 'shop-react') }")
  })

  test('link writes one init script in the Gradle user home and nothing in the app; unlink removes it', async () => {
    const { root, app, repository, home } = await fixture()
    try {
      const before = await readFile(join(app, 'android/app/build.gradle.kts'), 'utf8')
      const tools = androidTools(async () => '', { adb, gradleUserHome: home })
      const log: string[] = []
      const record = await tools.link({ target: app, artifact: repository, name: 'ShopReact', variant: 'dev', log: (line) => log.push(line) })
      const file = linkScriptFile(home, join(app, 'android'))
      expect(record).toEqual({ platform: 'android', target: app, project: join(app, 'android'), file, created: true, artifact: repository, variant: 'dev' })
      expect(await readdir(join(home, 'init.d'))).toEqual([file.split('/').at(-1)!])
      expect(await readFile(file, 'utf8')).toContain("includeModule('dev.example', 'shop-react')")
      expect(await readFile(join(app, 'android/app/build.gradle.kts'), 'utf8')).toBe(before)
      expect(log[0]).toBe(`linked ${join(app, 'android')} to the local dev artifact dev.example:shop-react:1.2.3 in ${repository}`)

      await tools.unlink(record, (line) => log.push(line))
      expect(await Bun.file(file).exists()).toBe(false)
      expect(log.at(-1)).toBe(`unlinked ${join(app, 'android')}: removed ${file}`)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('an app that does not depend on the artifact is refused', async () => {
    const { root, app, repository, home } = await fixture()
    try {
      await writeFile(join(app, 'android/app/build.gradle.kts'), 'dependencies {}\n')
      await expect(androidTools(async () => '', { adb, gradleUserHome: home }).link({ target: app, artifact: repository, name: 'ShopReact', variant: 'release', log: () => {} })).rejects.toThrow(
        `No build file under ${join(app, 'android')} declares dev.example:shop-react: add the published dependency to the app first, then link`,
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
