import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type DevOptions, parseDevArguments } from '../../src/commands/dev'
import { buildViewerData, openViewer, VIEWER_DATA_SCHEMA, type ViewerPlatform, viewerPlatform } from '../../src/viewer'
import { manifest } from './fixture'

describe('viewer data: the contract and the presets as data, read by the viewer at launch', () => {
  test('one entry per surface with its form, initial props and presets; problems are carried along', () => {
    const data = buildViewerData(manifest(), { Profile: [{ name: 'Ada', props: { userName: 'Ada' }, file: 'src/Profile.presets.json' }] }, [
      { file: 'src/x.presets.json', path: '', reason: 'not JSON' },
    ])
    expect(data.schema).toBe(VIEWER_DATA_SCHEMA)
    expect(data.artifact).toEqual({ name: 'ShopReact', version: '1.2.0' })
    expect(data.surfaces.map((surface) => surface.name)).toEqual(['PointsHistory', 'Profile'])
    expect(data.surfaces[1]).toEqual({
      name: 'Profile',
      fields: [{ key: 'userName', label: 'userName', optional: false, control: { kind: 'text' } }],
      initialProps: { userName: '' },
      presets: [{ name: 'Ada', props: { userName: 'Ada' }, file: 'src/Profile.presets.json' }],
    })
    expect(data.problems).toEqual([{ file: 'src/x.presets.json', path: '', reason: 'not JSON' }])
  })
})

/** The parsed options; these arguments never ask for help. */
function devOptions(args: string[]): DevOptions {
  const options = parseDevArguments(args, '/app')
  if (options === 'help') throw new Error(`${args.join(' ')} asked for help`)
  return options
}

describe('nuib dev options for the viewer', () => {
  test('the viewer is opt-in: off by default, --viewer with a platform turns it on, --device picks the simulator', () => {
    expect(devOptions([]).viewer).toBe(false)
    expect(devOptions(['ios']).viewer).toBe(false)
    expect(parseDevArguments(['ios', '--viewer', '--device', 'ABC'], '/app')).toMatchObject({ viewer: true, device: 'ABC' })
  })

  test('both platforms have a viewer', () => {
    expect(viewerPlatform('ios')?.platform).toBe('ios')
    expect(viewerPlatform('android')?.platform).toBe('android')
    expect(viewerPlatform('android')?.appFile).toBe('Viewer.apk')
  })
})

/** A platform that records its calls instead of building, installing and launching. */
function fakePlatform(calls: string[], engine = 'e'.repeat(64)): ViewerPlatform {
  return {
    platform: 'ios',
    template: join(import.meta.dir, '../../viewer/ios'),
    appFile: 'Viewer.app',
    async pickDevice({ requested }) {
      calls.push(`device ${requested ?? 'only booted'}`)
      return requested ?? 'SIM-1'
    },
    async packageArtifact() {
      calls.push('package')
      return { manifest: manifest({ engine }), artifact: '/out/ios/ShopReact' }
    },
    async build(request) {
      calls.push(`build ${request.reasons.join('; ')}`)
      await mkdir(request.app, { recursive: true })
      await writeFile(join(request.app, 'Info.plist'), 'app')
    },
    async stage(request) {
      calls.push(`stage ${request.data.surfaces.length} surfaces`)
      return request.app
    },
    async open(request) {
      calls.push(`open ${request.bundleId} ${request.url} on ${request.device}`)
      return { device: request.device }
    },
  }
}

describe('openViewer: build once per engine and template, then reuse', () => {
  test('the first run builds and caches the viewer; the second reuses it; an engine change rebuilds', async () => {
    const project = await mkdtemp(join(tmpdir(), 'nuib-viewer-project-'))
    await writeFile(join(project, 'package.json'), '{}')
    const lines: string[] = []
    const calls: string[] = []
    const options = { project, url: 'http://localhost:8090', log: (line: string) => lines.push(line) }

    const first = await openViewer(fakePlatform(calls), options)
    expect(first.built).toBe(true)
    expect(existsSync(join(first.cacheEntry, 'Viewer.app', 'Info.plist'))).toBe(true)
    expect(first.cacheEntry.startsWith(join(project, '.nuib', 'cache', 'viewer', 'ios'))).toBe(true)
    expect(calls).toEqual([
      'device only booted',
      'package',
      'build no viewer was built for this project yet',
      'stage 2 surfaces',
      'open dev.nitroui.brownfield.delivery.viewer.shopreact http://localhost:8090 on SIM-1',
    ])

    calls.length = 0
    const second = await openViewer(fakePlatform(calls), options)
    expect(second.built).toBe(false)
    expect(second.cacheEntry).toBe(first.cacheEntry)
    expect(calls).toEqual(['device only booted', 'package', 'stage 2 surfaces', 'open dev.nitroui.brownfield.delivery.viewer.shopreact http://localhost:8090 on SIM-1'])
    expect(lines.some((line) => line.includes('reusing the viewer built for engine eeeeeeeeeeee'))).toBe(true)

    calls.length = 0
    const third = await openViewer(fakePlatform(calls, '1'.repeat(64)), options)
    expect(third.built).toBe(true)
    expect(calls[2]).toBe('build the engine changed (eeeeeeeeeeee → 111111111111)')
  })

  test('the device is chosen before anything is packaged or built: an ambiguous one fails at once', async () => {
    const project = await mkdtemp(join(tmpdir(), 'nuib-viewer-project-'))
    const calls: string[] = []
    const platform = { ...fakePlatform(calls), pickDevice: async () => Promise.reject(new Error('2 simulators are booted: pass --viewer-device <udid>')) }
    await expect(openViewer(platform, { project, url: 'http://localhost:8090', log: () => {} })).rejects.toThrow('pass --viewer-device <udid>')
    expect(calls).toEqual([])
  })

  test('invalid presets are reported with file and reason, and the viewer still opens', async () => {
    const project = await mkdtemp(join(tmpdir(), 'nuib-viewer-project-'))
    await mkdir(join(project, 'src'), { recursive: true })
    await writeFile(join(project, 'src', 'Profile.presets.json'), JSON.stringify({ presets: [{ name: 'Bad', props: { userName: 3 } }] }))
    const lines: string[] = []
    const result = await openViewer(fakePlatform([]), { project, url: 'http://localhost:8090', log: (line) => lines.push(line) })
    expect(result.problems).toEqual([{ file: 'src/Profile.presets.json', path: 'presets[0].props.userName', reason: 'expected a string, got a number' }])
    expect(lines).toContain('nuib dev: invalid preset: src/Profile.presets.json: presets[0].props.userName: expected a string, got a number')
  })
})

