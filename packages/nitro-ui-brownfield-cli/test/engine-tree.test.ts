import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { useEngineTree } from '../src/android'

// The Android engine's build tree lives at fixed paths (nitro-ui-runtime's Gradle project), and the dev
// variant's engine differs from the release one (-DNITRO_UI_DEV_TOOLS=ON). Alternating `nuib package` and
// `nuib dev android` wiped and recompiled it on every switch; now the previous key's tree is kept aside and restored.

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'nuib-engine-tree-'))
  const cache = join(root, '.nuib', 'cache')
  const trees = [join(root, '.nitro', 'android', 'cxx'), join(root, '.nitro', 'android', 'runtime-build')]
  const lines: string[] = []
  /** A build for `key`: writes an object into each tree and the marker, as packageAndroid does after a build. */
  const build = async (key: string) => {
    for (const tree of trees) {
      await mkdir(tree, { recursive: true })
      await writeFile(join(tree, 'object.o'), key)
    }
    await mkdir(join(cache, 'engine', 'android'), { recursive: true })
    await writeFile(join(cache, 'engine', 'android', 'engine.json'), JSON.stringify({ key, fingerprints: { 'arm64-v8a': `fp-${key}` } }))
  }
  const contents = async () => Promise.all(trees.map(async (tree) => (existsSync(join(tree, 'object.o')) ? await readFile(join(tree, 'object.o'), 'utf8') : '(none)')))
  const use = (key: string, move?: (from: string, to: string) => Promise<void>) =>
    useEngineTree({ cache, trees, key, project: root, log: (line) => lines.push(line), ...(move === undefined ? {} : { move }) })
  return { root, cache, trees, lines, build, contents, use }
}

describe('Android engine tree: one per key, not wiped on a switch', () => {
  test('the same key is a hit and leaves the tree', async () => {
    const t = await setup()
    await t.build('release-key')
    expect(await t.use('release-key')).toEqual({ key: 'release-key', fingerprints: { 'arm64-v8a': 'fp-release-key' } })
    expect(await t.contents()).toEqual(['release-key', 'release-key'])
  })

  test('release, dev, release, dev: after the first build of each key, every switch restores the kept tree', async () => {
    const t = await setup()
    await t.build('release-key')
    // First dev package: no tree for its key yet, the release tree is kept aside and the paths are empty.
    expect(await t.use('dev-key')).toBeUndefined()
    expect(await t.contents()).toEqual(['(none)', '(none)'])
    await t.build('dev-key')
    // Back to release: its tree comes back with its marker (a hit), the dev tree is kept aside.
    expect(await t.use('release-key')).toEqual({ key: 'release-key', fingerprints: { 'arm64-v8a': 'fp-release-key' } })
    expect(await t.contents()).toEqual(['release-key', 'release-key'])
    expect(t.lines.at(-1)).toContain('android: engine key changed; restored the build tree kept for key release-key')
    // And dev again.
    expect((await t.use('dev-key'))?.key).toBe('dev-key')
    expect(await t.contents()).toEqual(['dev-key', 'dev-key'])
  })

  test('only one tree is kept aside: a third key evicts the oldest', async () => {
    const t = await setup()
    await t.build('a')
    expect(await t.use('b')).toBeUndefined()
    await t.build('b')
    expect(await t.use('c')).toBeUndefined() // keeps b aside, drops a
    await t.build('c')
    expect(await t.use('a')).toBeUndefined()
    expect(await t.contents()).toEqual(['(none)', '(none)'])
    expect((await t.use('c'))?.key).toBe('c')
  })

  test('a failed build after a switch does not evict the tree kept aside', async () => {
    const t = await setup()
    await t.build('release-key')
    expect(await t.use('dev-key')).toBeUndefined() // release kept aside
    // The dev build fails: objects but no marker.
    for (const tree of t.trees) {
      await mkdir(tree, { recursive: true })
      await writeFile(join(tree, 'object.o'), 'half-built')
    }
    expect(await t.use('dev-key')).toBeUndefined() // the half-built tree is wiped
    expect((await t.use('release-key'))?.key).toBe('release-key')
    expect(await t.contents()).toEqual(['release-key', 'release-key'])
  })

  test('when the cache is on another volume (rename fails with EXDEV), the tree is wiped as before', async () => {
    const t = await setup()
    await t.build('release-key')
    const crossDevice = async () => {
      throw Object.assign(new Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' })
    }
    expect(await t.use('dev-key', crossDevice)).toBeUndefined()
    expect(await t.contents()).toEqual(['(none)', '(none)'])
    expect(t.lines.at(-1)).toContain('android: engine key changed, wiping')
    // Nothing was kept, so going back to release is a miss.
    await t.build('dev-key')
    expect(await t.use('release-key', crossDevice)).toBeUndefined()
  })

  test('a tree without a marker (a failed build) is wiped, never kept or reported as a hit', async () => {
    const t = await setup()
    for (const tree of t.trees) {
      await mkdir(tree, { recursive: true })
      await writeFile(join(tree, 'object.o'), 'half-built')
    }
    expect(await t.use('release-key')).toBeUndefined()
    expect(await t.contents()).toEqual(['(none)', '(none)'])
    expect(t.lines.at(-1)).toContain('android: engine key changed, wiping')
  })
})
