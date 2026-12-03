import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pairingFile } from '../../src/platform/ios'
import { buildViewerData } from '../../src/viewer'
import { viewerInputs } from '../../src/viewer/cache'
import { iosViewer, renderProject } from '../../src/viewer/ios'
import { manifest } from './fixture'

const inputs = viewerInputs('ios', manifest(), 't'.repeat(64))
const data = buildViewerData(manifest(), {}, [])

describe('iOS viewer template', () => {
  test('rendering writes the only project-specific source: the ViewerArtifact package, bundle id and data', async () => {
    const directory = join(await mkdtemp(join(tmpdir(), 'nuib-viewer-render-')), 'project')
    await renderProject(directory, '/p/.nuib/viewer/ios/artifact/ios/ShopReact', { ...inputs, minimum: '17.0' }, data)
    const pkg = await readFile(join(directory, 'ViewerArtifact', 'Package.swift'), 'utf8')
    expect(pkg).toContain('.package(path: "/p/.nuib/viewer/ios/artifact/ios/ShopReact")')
    expect(pkg).toContain('.product(name: "ShopReact", package: "ShopReact")')
    expect(pkg).toContain('platforms: [.iOS("17.0")]')
    const source = await readFile(join(directory, 'ViewerArtifact', 'Sources', 'ViewerArtifact', 'Artifact.swift'), 'utf8')
    expect(source).toContain('@_exported import ShopReact')
    expect(source).toContain('ShopReact.surfaces.map(\\.name)')
    expect(source).toContain('ShopReact.start(policy: policy)')
    const pbxproj = await readFile(join(directory, 'Viewer.xcodeproj', 'project.pbxproj'), 'utf8')
    expect(pbxproj).toContain('PRODUCT_BUNDLE_IDENTIFIER = dev.nitroui.brownfield.delivery.viewer.shopreact;')
    expect(pbxproj).toContain('PRODUCT_BUNDLE_IDENTIFIER = dev.nitroui.brownfield.delivery.viewer.uitests;')
    expect(pbxproj).not.toContain('IPHONEOS_DEPLOYMENT_TARGET = 16.0;')
    expect(JSON.parse(await readFile(join(directory, 'Viewer', 'viewer.json'), 'utf8')).schema).toBe('nuib.viewer/1')
  })

  test('the app template names no project: no artifact module, no surface (the UI tests target a rendered project)', async () => {
    const template = join(import.meta.dir, '../../viewer/ios')
    const files = ['Viewer/**/*.swift', 'Viewer.xcodeproj/**/*.pbxproj', 'Viewer.xcodeproj/**/*.xcscheme'].flatMap((pattern) => Array.from(new Bun.Glob(pattern).scanSync(template)))
    expect(files.length).toBeGreaterThan(3)
    for (const file of files) {
      const text = await readFile(join(template, file), 'utf8')
      expect({ file, hit: /HostUI|ShopReact|import NitroBrownfield|NitroBrownfieldCore/.test(text) }).toEqual({ file, hit: false })
    }
  })
})

describe('iOS viewer: stage and open', () => {
  test('choosing the simulator: errors name --device, the option of nuib dev ios --viewer', async () => {
    const list = (devices: { udid: string; name: string }[]) =>
      JSON.stringify({ devices: { ios: devices.map((device) => ({ ...device, state: 'Booted' })) } })
    const viewer = (json: string) => iosViewer(async () => json)
    expect(await viewer(list([{ udid: 'A-1', name: 'One' }])).pickDevice({})).toBe('A-1')
    expect(await viewer(list([{ udid: 'A-1', name: 'One' }, { udid: 'B-2', name: 'Two' }])).pickDevice({ requested: 'Two' })).toBe('B-2')
    await expect(viewer(list([{ udid: 'A-1', name: 'One' }, { udid: 'B-2', name: 'Two' }])).pickDevice({})).rejects.toThrow(
      '2 simulators are booted (One A-1, Two B-2): pass --device <udid>',
    )
    await expect(viewer(list([])).pickDevice({})).rejects.toThrow('No simulator is booted: boot one, then run the command again')
  })

  test('stage copies the cached app, puts in the current framework and viewer.json, and signs it ad hoc', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nuib-viewer-stage-'))
    const app = join(root, 'entry', 'Viewer.app')
    await mkdir(join(app, 'Frameworks', 'ShopReact.framework'), { recursive: true })
    await writeFile(join(app, 'Frameworks', 'ShopReact.framework', 'ShopReact'), 'old')
    const wrapper = join(root, 'artifact', 'ShopReact')
    const slice = join(wrapper, 'ShopReact.xcframework', 'ios-arm64-simulator', 'ShopReact.framework')
    await mkdir(slice, { recursive: true })
    await writeFile(join(slice, 'ShopReact'), 'new')
    const commands: string[][] = []
    const viewer = iosViewer(async (command) => {
      commands.push(command)
      return ''
    })
    const staged = await viewer.stage({ entry: join(root, 'entry'), app, artifact: wrapper, manifest: manifest(), data, log: () => {} })
    expect(await readFile(join(staged, 'Frameworks', 'ShopReact.framework', 'ShopReact'), 'utf8')).toBe('new')
    expect(await readFile(join(app, 'Frameworks', 'ShopReact.framework', 'ShopReact'), 'utf8')).toBe('old')
    expect(JSON.parse(await readFile(join(staged, 'viewer.json'), 'utf8')).surfaces).toHaveLength(2)
    expect(commands.map((command) => command.slice(0, 3).join(' '))).toEqual(['codesign --force --sign', 'codesign --force --sign'])
  })

  test('open installs on the chosen simulator, writes the pairing and relaunches the viewer', async () => {
    const container = await mkdtemp(join(tmpdir(), 'nuib-viewer-container-'))
    const commands: string[][] = []
    const booted = JSON.stringify({
      devices: { ios: [{ udid: 'A-1', name: 'One', state: 'Booted' }, { udid: 'B-2', name: 'Two', state: 'Booted' }] },
    })
    const apps = { 'dev.nitroui.brownfield.delivery.viewer.shopreact': { CFBundleIdentifier: 'dev.nitroui.brownfield.delivery.viewer.shopreact', ApplicationType: 'User', Path: join(container, 'Viewer.app') } }
    await mkdir(join(container, 'Viewer.app', 'Frameworks', 'ShopReact.framework'), { recursive: true })
    const viewer = iosViewer(async (command) => {
      commands.push(command)
      const line = command.join(' ')
      if (line.startsWith('xcrun simctl list devices')) return booted
      if (line.startsWith('sh -c xcrun simctl listapps')) return JSON.stringify(apps)
      if (line.startsWith('plutil -extract')) return 'dev\n'
      if (line.startsWith('xcrun simctl get_app_container')) return `${container}\n`
      return ''
    })
    const lines: string[] = []
    const result = await viewer.open({ app: '/staged/Viewer.app', bundleId: 'dev.nitroui.brownfield.delivery.viewer.shopreact', name: 'ShopReact', url: 'http://localhost:8090', device: 'B-2', log: (line) => lines.push(line) })
    expect(result).toEqual({ device: 'B-2' })
    expect(commands[1]).toEqual(['xcrun', 'simctl', 'install', 'B-2', '/staged/Viewer.app'])
    expect(await readFile(pairingFile(container), 'utf8')).toBe('http://localhost:8090\n')
    expect(commands.at(-1)).toEqual(['xcrun', 'simctl', 'launch', 'B-2', 'dev.nitroui.brownfield.delivery.viewer.shopreact'])
    expect(existsSync(pairingFile(container))).toBe(true)
  })
})
