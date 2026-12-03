import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { androidEngineSettings } from '../../src/android'
import { iosEngineSettings } from '../../src/ios'
import { clangPrefixMapFlags, gradlePrefixMapProperty, PATH_MAP_VERSION, pathPrefixMaps, xcodePrefixMapSettings } from '../../src/platform/prefix-map'

describe('the path prefix maps of a packaging build', () => {
  test('home becomes ~ and the workspace becomes ., general first because the last matching map wins', async () => {
    const home = await mkdtemp(join(tmpdir(), 'nuib-home-'))
    const workspace = join(home, 'work/repo')
    await mkdir(workspace, { recursive: true })
    const maps = await pathPrefixMaps({ workspace, home })
    const realHome = await realpath(home)
    // macOS: tmpdir() is under /var, whose real path is /private/var; both spellings are mapped.
    const expected = [
      { from: home, to: '~' },
      ...(realHome === home ? [] : [{ from: realHome, to: '~' }]),
      { from: workspace, to: '.' },
      ...(realHome === home ? [] : [{ from: join(realHome, 'work/repo'), to: '.' }]),
    ]
    expect(maps).toEqual(expected)
  })

  test('a workspace reached through a symbolic link maps both spellings; duplicates and the root are dropped', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'nuib-link-')))
    await mkdir(join(root, 'real/repo'), { recursive: true })
    await symlink(join(root, 'real'), join(root, 'alias'))
    const maps = await pathPrefixMaps({ workspace: join(root, 'alias/repo'), home: '/' })
    expect(maps).toEqual([
      { from: join(root, 'alias/repo'), to: '.' },
      { from: join(root, 'real/repo'), to: '.' },
    ])
  })

  test('clang flags, the Gradle property and the xcodebuild settings carry every map in order', () => {
    const maps = [
      { from: '/h', to: '~' },
      { from: '/h/my repo', to: '.' },
    ]
    expect(clangPrefixMapFlags(maps)).toEqual(['-ffile-prefix-map=/h=~', '-ffile-prefix-map=/h/my repo=.'])
    expect(JSON.parse(gradlePrefixMapProperty(maps))).toEqual([
      ['/h', '~'],
      ['/h/my repo', '.'],
    ])
    expect(xcodePrefixMapSettings(maps)).toEqual([
      'OTHER_CFLAGS=$(inherited) -ffile-prefix-map=/h=~ "-ffile-prefix-map=/h/my repo=."',
      'OTHER_SWIFT_FLAGS=$(inherited) -enable-upcoming-feature ConciseMagicFile -file-prefix-map /h=~ -file-prefix-map "/h/my repo=."',
    ])
  })

  test('the scheme is part of both engine keys, so caches built without it are not reused', () => {
    expect(androidEngineSettings(['arm64-v8a'], 'release', {}).pathMap).toBe(PATH_MAP_VERSION)
    expect(iosEngineSettings({ minimum: '16.0', module: 'ShopReact', exportList: true, variant: 'release', toolchain: { xcode: 'Xcode 27.2', swift: '6.4.2' } }).pathMap).toBe(PATH_MAP_VERSION)
  })
})
