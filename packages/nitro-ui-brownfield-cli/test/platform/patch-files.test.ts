import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { engineHash } from '../../src/hash'
import { patchFiles } from '../../src/platform/patch-files'

function workspace(): { root: string; project: string; patch: string } {
  const root = mkdtempSync(join(tmpdir(), 'nuib-patch-files-'))
  const project = join(root, 'apps/surfaces')
  mkdirSync(project, { recursive: true })
  mkdirSync(join(root, 'patches'))
  const patch = join(root, 'patches/nitro-ui-renderer@0.6.1.patch')
  writeFileSync(patch, 'first\n')
  writeFileSync(join(root, 'package.json'), JSON.stringify({ patchedDependencies: { 'nitro-ui-renderer@0.6.1': 'patches/nitro-ui-renderer@0.6.1.patch' } }))
  writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'surfaces' }))
  return { root, project, patch }
}

describe('the patches of installed packages as engine inputs', () => {
  test('finds the patch files the project or a directory above it declares', async () => {
    const { project, patch } = workspace()
    expect(await patchFiles(project)).toEqual([{ label: 'patch nitro-ui-renderer@0.6.1', path: patch }])
  })

  test('a project without patches has none', async () => {
    const root = mkdtempSync(join(tmpdir(), 'nuib-patch-files-'))
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'surfaces' }))
    expect(await patchFiles(root, root)).toEqual([])
  })

  test('a patch file that is declared and missing is left out', async () => {
    const root = mkdtempSync(join(tmpdir(), 'nuib-patch-files-'))
    writeFileSync(join(root, 'package.json'), JSON.stringify({ patchedDependencies: { 'a@1.0.0': 'patches/a.patch' } }))
    expect(await patchFiles(root, root)).toEqual([])
  })

  test('the engine key changes when a patch changes and the package version does not', async () => {
    const { project, patch } = workspace()
    const key = async () => (await engineHash({ platform: 'ios', roots: [], files: await patchFiles(project), settings: {}, normalize: [] })).hash
    const before = await key()
    writeFileSync(patch, 'second\n')
    expect(await key()).not.toBe(before)
  })
})
