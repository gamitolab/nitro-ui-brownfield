import { describe, expect, test } from 'bun:test'
import { cp, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rebuildReasons, templateHash, VIEWER_TEMPLATES, viewerBundleId, viewerInputs, viewerKey } from '../../src/viewer/cache'
import { contract, manifest } from './fixture'

const template = 'b'.repeat(64)

describe('viewer cache key', () => {
  test('the key covers platform, engine hash, template, artifact name, bundle id and minimum OS', () => {
    expect(viewerInputs('ios', manifest(), template)).toEqual({
      platform: 'ios',
      engine: 'e'.repeat(64),
      template,
      name: 'ShopReact',
      bundleId: 'dev.nitroui.brownfield.delivery.viewer.shopreact',
      minimum: '16.0',
    })
    expect(viewerKey(viewerInputs('ios', manifest(), template))).toMatch(/^[0-9a-f]{64}$/)
  })

  test('an engine change or a template change gives a new key: the viewer is rebuilt', () => {
    const base = viewerKey(viewerInputs('ios', manifest(), template))
    expect(viewerKey(viewerInputs('ios', manifest({ engine: '1'.repeat(64) }), template))).not.toBe(base)
    expect(viewerKey(viewerInputs('ios', manifest(), 'c'.repeat(64)))).not.toBe(base)
  })

  test('a contract change, new presets or app code (framework and facade hashes) keep the key: no rebuild', () => {
    const base = viewerKey(viewerInputs('ios', manifest(), template))
    const changed = manifest({
      framework: '2'.repeat(64),
      facade: '3'.repeat(64),
      contract: { ...contract, surfaces: [...contract.surfaces, { name: 'Badge', props: [] }] },
    })
    expect(viewerKey(viewerInputs('ios', changed, template))).toBe(base)
  })

  test('the reasons name what changed since the last build', () => {
    const before = viewerInputs('ios', manifest(), template)
    expect(rebuildReasons(undefined, before)).toEqual(['no viewer was built for this project yet'])
    expect(rebuildReasons(before, before)).toEqual([])
    expect(rebuildReasons(before, viewerInputs('ios', manifest({ engine: '1'.repeat(64) }), 'c'.repeat(64)))).toEqual([
      'the engine changed (eeeeeeeeeeee → 111111111111)',
      'the viewer template changed (bbbbbbbbbbbb → cccccccccccc)',
    ])
  })

  test('the bundle id lives under dev.nitroui.brownfield.delivery.viewer and is one per artifact', () => {
    expect(viewerBundleId('HostUI')).toBe('dev.nitroui.brownfield.delivery.viewer.hostui')
    expect(viewerBundleId('Shop_React-2')).toBe('dev.nitroui.brownfield.delivery.viewer.shop-react-2')
  })

  test('the template hash follows the template files and ignores Xcode user state', async () => {
    const copy = await mkdtemp(join(tmpdir(), 'nuib-viewer-template-'))
    await cp(VIEWER_TEMPLATES.ios, copy, { recursive: true })
    const before = await templateHash(copy)
    expect(before).toBe(await templateHash(VIEWER_TEMPLATES.ios))
    await writeFile(join(copy, '.DS_Store'), 'x')
    await mkdir(join(copy, 'Viewer.xcodeproj', 'xcuserdata', 'me.xcuserdatad'), { recursive: true })
    await writeFile(join(copy, 'Viewer.xcodeproj', 'xcuserdata', 'me.xcuserdatad', 'state.plist'), 'x')
    expect(await templateHash(copy)).toBe(before)
    await writeFile(join(copy, 'Viewer', 'Extra.swift'), '// a change to the template\n')
    expect(await templateHash(copy)).not.toBe(before)
  })
})
