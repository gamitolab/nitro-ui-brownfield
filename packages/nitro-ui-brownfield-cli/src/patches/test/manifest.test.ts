import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildManifest, loadManifest, MANIFEST_SCHEMA } from '../manifest'
import { buildManifestCommand } from '../build-manifest'
import { alpha, beta, patchFileName, patchSetFixture, writeTree } from './fixture'

// The manifest lists, per patch, the package, its exact version, the patch file, its sha256 and the sha256 of
// every file the patch changes, before and after (null when absent: added and deleted files). Nothing about the
// packages is hard-coded: the fixture packages are fake and everything comes from the trees and patch files.

const sha = (text: string) => createHash('sha256').update(text).digest('hex')

describe('manifest', () => {
  test('built from patch files plus pristine and patched trees', async () => {
    const set = await patchSetFixture()
    const manifest = await loadManifest(set.patchSet)
    expect(manifest.schema).toBe(MANIFEST_SCHEMA)
    expect(manifest.label).toBe('Fixture UI 1.0')
    expect(manifest.patches.map((p) => `${p.name}@${p.version} ${p.file}`)).toEqual([
      '@fixture/beta@2.3.4 @fixture+beta@2.3.4.patch',
      'fixture-alpha@1.0.0 fixture-alpha@1.0.0.patch',
    ])
    const a = manifest.patches.find((p) => p.name === alpha.name)!
    expect(a.sha256).toBe(sha(readFileSync(join(set.patchSet, patchFileName(alpha)), 'utf8')))
    expect(a.files).toEqual({
      'Package.swift': { before: sha(alpha.pristine['Package.swift']!), after: sha(alpha.patched['Package.swift']!) },
      'Sources/New.swift': { before: null, after: sha(alpha.patched['Sources/New.swift']!) },
      'gone.txt': { before: sha(alpha.pristine['gone.txt']!), after: null },
      'index.js': { before: sha(alpha.pristine['index.js']!), after: sha(alpha.patched['index.js']!) },
    })
  })

  test('refuses when pristine tree plus patch is not the patched tree, naming the files', async () => {
    const set = await patchSetFixture()
    writeTree(join(set.patched, beta.name), beta, { ...beta.patched, 'README.md': 'changed outside the patch\n' })
    await expect(buildManifest({ patches: set.patchSet, pristine: set.pristine, patched: set.patched, label: 'x' })).rejects.toThrow(
      '@fixture+beta@2.3.4.patch: the pristine tree plus the patch differs from the patched tree in: README.md',
    )
  })

  test('the build tool writes manifest.json next to the patches and reports it', async () => {
    const set = await patchSetFixture()
    const before = readFileSync(join(set.patchSet, 'manifest.json'), 'utf8')
    writeFileSync(join(set.patchSet, 'manifest.json'), '')
    const out: string[] = []
    const code = await buildManifestCommand(['--patches', set.patchSet, '--pristine', set.pristine, '--patched', set.patched, '--label', 'Fixture UI 1.0'], (l) => out.push(l))
    expect(code).toBe(0)
    expect(out.join('\n')).toBe(`manifest written: ${join(set.patchSet, 'manifest.json')} (2 patches: @fixture/beta@2.3.4, fixture-alpha@1.0.0)`)
    expect(readFileSync(join(set.patchSet, 'manifest.json'), 'utf8')).toBe(before)
  })

  test('the schema id is nuib.nitro-ui-patches/1, and a manifest with another id is refused, naming the id it found', async () => {
    expect(MANIFEST_SCHEMA).toBe('nuib.nitro-ui-patches/1')
    const set = await patchSetFixture()
    const path = join(set.patchSet, 'manifest.json')
    writeFileSync(path, readFileSync(path, 'utf8').replace('"nuib.nitro-ui-patches/1"', '"other.nitro-ui-patches/1"'))
    await expect(loadManifest(set.patchSet)).rejects.toThrow(
      `the patch set is damaged: ${path} has schema "other.nitro-ui-patches/1", expected nuib.nitro-ui-patches/1. Reinstall nuib.`,
    )
  })

  test('a patch file that no longer matches its manifest hash is refused when loading', async () => {
    const set = await patchSetFixture()
    writeFileSync(join(set.patchSet, patchFileName(alpha)), 'tampered\n')
    await expect(loadManifest(set.patchSet)).rejects.toThrow(`the patch set is damaged: ${patchFileName(alpha)} does not match its sha256 in manifest.json`)
  })
})
