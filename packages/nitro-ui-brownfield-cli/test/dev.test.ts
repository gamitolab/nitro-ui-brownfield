import { describe, expect, test } from 'bun:test'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseDevArguments, usage } from '../src/commands/dev'
import { platformTools } from '../src/platform'
import { iosTools, pairingFile, pickApp, pickDevice } from '../src/platform/ios'

describe('nuib dev arguments', () => {
  test('nuib dev: the dev server only, no platform, no viewer', () => {
    expect(parseDevArguments([], '/app')).toEqual({ project: '/app', viewer: false })
  })

  test('nuib dev ios and nuib dev android name the platform of the host app', () => {
    expect(parseDevArguments(['ios'], '/app')).toEqual({ project: '/app', platform: 'ios', viewer: false })
    expect(parseDevArguments(['android', '--device', 'emulator-5554'], '/app')).toEqual({ project: '/app', platform: 'android', viewer: false, device: 'emulator-5554' })
  })

  test('--viewer opens the viewer instead of the host and needs a platform', () => {
    expect(parseDevArguments(['ios', '--viewer'], '/app')).toEqual({ project: '/app', platform: 'ios', viewer: true })
    expect(parseDevArguments(['--viewer', 'android'], '/app')).toEqual({ project: '/app', platform: 'android', viewer: true })
    expect(() => parseDevArguments(['--viewer'], '/app')).toThrow('--viewer needs a platform: nuib dev ios --viewer or nuib dev android --viewer')
  })

  test('--port, --project and --help keep their meaning', () => {
    expect(parseDevArguments(['--port', '8090', '--project', 'react'], '/app')).toEqual({ project: '/app/react', port: 8090, viewer: false })
    expect(parseDevArguments(['-h'], '/app')).toBe('help')
    expect(parseDevArguments(['ios', '--help'], '/app')).toBe('help')
  })

  test('--viewer-device is still accepted, as --device', () => {
    expect(parseDevArguments(['ios', '--viewer', '--viewer-device', 'ABC'], '/app')).toEqual({ project: '/app', platform: 'ios', viewer: true, device: 'ABC' })
  })

  test('the removed flags say what replaces them', () => {
    expect(() => parseDevArguments(['--no-viewer'], '/app')).toThrow('--no-viewer was removed: nuib dev starts the dev server only; the viewer is opt-in (nuib dev ios --viewer)')
    for (const flag of ['--attach', '--unpair', '--no-server', '--app', '--url']) {
      expect(() => parseDevArguments([flag], '/app')).toThrow(
        `${flag} was removed: nuib dev ios and nuib dev android build, link, install and open the host app with the dev server; to point an app at another server, see docs/advanced.md`,
      )
    }
    expect(() => parseDevArguments(['--platform', 'android'], '/app')).toThrow('--platform was removed: name the platform, nuib dev ios or nuib dev android (add --viewer for the viewer)')
  })

  test('rejects what it does not know', () => {
    expect(() => parseDevArguments(['--port', 'eighty'], '/app')).toThrow('--port must be a TCP port, got "eighty"')
    expect(() => parseDevArguments(['web'], '/app')).toThrow('nuib dev takes ios or android, got "web"')
    expect(() => parseDevArguments(['ios', 'android'], '/app')).toThrow('nuib dev takes one platform, got "ios" and "android"')
    expect(() => parseDevArguments(['--device', 'X'], '/app')).toThrow('--device needs a platform: nuib dev ios --device <udid|name> or nuib dev android --device <serial>')
    expect(() => parseDevArguments(['--fast'], '/app')).toThrow('Unknown option "--fast". Run nuib dev --help.')
  })

  test('the usage shows the simple flow first and no removed flag', () => {
    for (const line of ['nuib dev ', 'nuib dev ios', 'nuib dev android', '--viewer']) expect(usage).toContain(line)
    for (const removed of ['--attach', '--no-viewer', '--unpair', '--no-server']) expect(usage).not.toContain(removed)
  })
})

const booted = (devices: { udid: string; name: string }[]) =>
  JSON.stringify({ devices: { 'com.apple.CoreSimulator.SimRuntime.iOS-27-0': devices.map((device) => ({ ...device, state: 'Booted' })) } })

describe('iOS: which simulator and which app to pair (the viewer, nuib dev ios)', () => {
  test('one booted simulator is used without --device', () => {
    expect(pickDevice(booted([{ udid: 'A-1', name: 'iPhone' }]), undefined)).toEqual({ udid: 'A-1', name: 'iPhone' })
  })

  test('several booted simulators need --device; it matches the UDID or the name', () => {
    const list = booted([{ udid: 'A-1', name: 'One' }, { udid: 'B-2', name: 'Two' }])
    expect(() => pickDevice(list, undefined)).toThrow('2 simulators are booted (One A-1, Two B-2): pass --device <udid>')
    expect(pickDevice(list, 'B-2')).toEqual({ udid: 'B-2', name: 'Two' })
    expect(pickDevice(list, 'One')).toEqual({ udid: 'A-1', name: 'One' })
    expect(() => pickDevice(list, 'C-3')).toThrow('No booted simulator is "C-3" (booted: One A-1, Two B-2)')
  })

  test('no booted simulator is an error that says what to do', () => {
    expect(() => pickDevice(booted([]), undefined)).toThrow('No simulator is booted: boot one, then run the command again')
  })

  const apps = [
    { bundleId: 'dev.example.shop', path: '/apps/Shop.app', variant: 'dev' as const },
    { bundleId: 'dev.example.other', path: '/apps/Other.app', variant: 'release' as const },
  ]

  test('the one app that embeds the dev variant is picked without --app', () => {
    expect(pickApp(apps, undefined, 'ShopReact')).toBe('dev.example.shop')
  })

  test('an app with the release variant is refused: the release binary never reads a pairing', () => {
    expect(() => pickApp(apps, 'dev.example.other', 'ShopReact')).toThrow(
      'dev.example.other embeds the release variant of ShopReact, which never reads a pairing. Link the dev variant (nuib link --dev <app project>), rebuild and install the app, then attach again.',
    )
  })

  test('no app, several apps, or an app without the artifact are errors that name the apps', () => {
    expect(() => pickApp([], undefined, 'ShopReact')).toThrow('No app on this simulator embeds ShopReact.framework: build and install the app first')
    const two = [apps[0]!, { ...apps[0]!, bundleId: 'dev.example.shop2' }]
    expect(() => pickApp(two, undefined, 'ShopReact')).toThrow('2 apps embed the dev variant of ShopReact (dev.example.shop, dev.example.shop2): pass --app <bundle id>')
    expect(() => pickApp(apps, 'dev.example.none', 'ShopReact')).toThrow('dev.example.none is not installed on this simulator or does not embed ShopReact.framework')
  })

  test("without --app, an installed viewer is not counted: the developer's own dev app is picked; --app still reaches the viewer", () => {
    const viewer = { ...apps[0]!, bundleId: 'dev.nitroui.brownfield.delivery.viewer.shopreact' }
    expect(pickApp([...apps, viewer], undefined, 'ShopReact')).toBe('dev.example.shop')
    expect(pickApp([...apps, viewer], 'dev.nitroui.brownfield.delivery.viewer.shopreact', 'ShopReact')).toBe('dev.nitroui.brownfield.delivery.viewer.shopreact')
    expect(() => pickApp([viewer], undefined, 'ShopReact')).toThrow(
      'No app on this simulator embeds ShopReact.framework (the viewer dev.nitroui.brownfield.delivery.viewer.shopreact is left out; pass --app to pair it): build and install the app first',
    )
  })

  test('the pairing file is where the library reads it, in the app data container', () => {
    expect(pairingFile('/data/Container')).toBe('/data/Container/Library/Application Support/nitro-ui-brownfield/dev-server')
  })
})

describe('iOS pairing: what it runs (the viewer)', () => {
  test('writes the URL into the app container and relaunches the app; --unpair removes it and relaunches', async () => {
    const container = await mkdtemp(join(tmpdir(), 'nuib-attach-'))
    const app = join(container, 'Shop.app')
    await mkdir(join(app, 'Frameworks/ShopReact.framework'), { recursive: true })
    const commands: string[][] = []
    const exec = async (command: string[]) => {
      commands.push(command)
      const line = command.join(' ')
      if (line.startsWith('xcrun simctl list devices booted -j')) return booted([{ udid: 'A-1', name: 'iPhone' }])
      if (line.startsWith('sh -c xcrun simctl listapps A-1')) {
        return JSON.stringify({ 'dev.example.shop': { CFBundleIdentifier: 'dev.example.shop', ApplicationType: 'User', Path: app } })
      }
      if (line.startsWith('plutil -extract NitroUIBrownfieldVariant raw')) return 'dev\n'
      if (line.startsWith('xcrun simctl get_app_container A-1 dev.example.shop data')) return `${container}\n`
      return ''
    }
    try {
      const tools = iosTools(exec)
      const result = await tools.attach({ name: 'ShopReact', url: 'http://localhost:8090', log: () => {} })
      expect(result).toEqual({ device: 'A-1', app: 'dev.example.shop', pairing: pairingFile(container) })
      expect(await readFile(pairingFile(container), 'utf8')).toBe('http://localhost:8090\n')
      expect(commands.map((command) => command.join(' '))).toContain('xcrun simctl terminate A-1 dev.example.shop')
      expect(commands.at(-1)).toEqual(['xcrun', 'simctl', 'launch', 'A-1', 'dev.example.shop'])

      commands.length = 0
      await tools.detach({ name: 'ShopReact', log: () => {} })
      expect(await Bun.file(pairingFile(container)).exists()).toBe(false)
      expect(commands.at(-1)).toEqual(['xcrun', 'simctl', 'launch', 'A-1', 'dev.example.shop'])
    } finally {
      await rm(container, { recursive: true, force: true })
    }
  })
})

describe('platform tools', () => {
  test('Android is implemented (test/android-tools.test.ts)', () => {
    expect(platformTools('android').platform).toBe('android')
  })

  test('iOS is implemented', () => {
    expect(platformTools('ios').platform).toBe('ios')
  })
})
