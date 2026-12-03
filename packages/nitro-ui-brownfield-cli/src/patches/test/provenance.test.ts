import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildManifestCommand } from '../build-manifest'
import { EXIT, install, status, verify } from '../commands'
import { buildManifest, loadManifest, tarballFileName, writeManifest, type Manifest } from '../manifest'
import { alpha, appFixture, beta, packages, patchSetFixture, text, writeTree, type FakePackage } from './fixture'

// The manifest records, per patch, the npm tarball the patch was made against (sha256, sha1 and the npm
// `dist.integrity`), so `verify` can name it. The tarball is optional: a manifest without it reads and prints as
// before. Provenance is the exact version, the tarball checksums and the sha256 of each patch file: no commit id of
// any repository, so a manifest that records one is refused.

const COMMIT = '89a07ae3a3cd3c61aa56a14a5cf8fefdad19ba75'

/** Packs a fake package the way npm does: a gzipped tar with the package under `package/`. */
function packTarball(pkg: FakePackage, into: string, files: Record<string, string> = pkg.pristine): string {
  const stage = mkdtempSync(join(into, 'pack-'))
  writeTree(join(stage, 'package'), pkg, files)
  const path = join(into, tarballFileName(pkg.name, pkg.version))
  const tar = Bun.spawnSync(['tar', '-czf', path, '-C', stage, 'package'])
  if (tar.exitCode !== 0) throw new Error(tar.stderr.toString())
  return path
}

const digest = (algorithm: string, data: Uint8Array) => createHash(algorithm).update(data)

async function setWithTarballs() {
  const set = await patchSetFixture()
  const tarballs = join(set.scratch, 'tarballs')
  mkdirSync(tarballs, { recursive: true })
  for (const pkg of packages) packTarball(pkg, tarballs)
  return { ...set, tarballs }
}

describe('provenance in the manifest', () => {
  test('tarball names follow npm pack: a scoped name drops the @ and writes / as -', () => {
    expect(tarballFileName('nitro-ui-renderer', '0.3.0')).toBe('nitro-ui-renderer-0.3.0.tgz')
    expect(tarballFileName('@fixture/beta', '2.3.4')).toBe('fixture-beta-2.3.4.tgz')
  })

  test('buildManifest records each tarball (sha256, sha1, integrity) and no commit id', async () => {
    const set = await setWithTarballs()
    const manifest = await buildManifest({ patches: set.patchSet, pristine: set.pristine, patched: set.patched, label: 'Fixture UI 1.0', tarballs: set.tarballs })
    expect('source' in manifest).toBe(false)
    for (const entry of manifest.patches) {
      const bytes = readFileSync(join(set.tarballs, tarballFileName(entry.name, entry.version)))
      expect(entry.tarball).toEqual({
        sha256: digest('sha256', bytes).digest('hex'),
        sha1: digest('sha1', bytes).digest('hex'),
        integrity: `sha512-${digest('sha512', bytes).digest('base64')}`,
      })
    }
    // Key order of the written JSON: provenance next to what it qualifies.
    await writeManifest(join(set.patchSet, 'manifest.json'), manifest)
    const raw = readFileSync(join(set.patchSet, 'manifest.json'), 'utf8')
    expect(Object.keys(JSON.parse(raw))).toEqual(['schema', 'label', 'patches'])
    expect(Object.keys(JSON.parse(raw).patches[0])).toEqual(['name', 'version', 'file', 'sha256', 'tarball', 'files'])
    await loadManifest(set.patchSet)
  })

  test('without --tarballs the manifest has no tarball keys', async () => {
    const set = await patchSetFixture()
    const manifest = await buildManifest({ patches: set.patchSet, pristine: set.pristine, patched: set.patched, label: 'Fixture UI 1.0' })
    expect('source' in manifest).toBe(false)
    expect(manifest.patches.every((p) => !('tarball' in p))).toBe(true)
  })

  test('refuses a tarball whose contents are not the pristine tree, naming the files', async () => {
    const set = await setWithTarballs()
    packTarball(alpha, set.tarballs, { ...alpha.pristine, 'index.js': 'export const a = 0\n' })
    await expect(buildManifest({ patches: set.patchSet, pristine: set.pristine, patched: set.patched, label: 'x', tarballs: set.tarballs })).rejects.toThrow(
      `fixture-alpha@1.0.0.patch: the tarball ${tarballFileName(alpha.name, alpha.version)} differs from the pristine tree in: index.js`,
    )
  })

  test('refuses a missing tarball', async () => {
    const set = await setWithTarballs()
    const empty = join(set.scratch, 'no-tarballs')
    mkdirSync(empty)
    await expect(buildManifest({ patches: set.patchSet, pristine: set.pristine, patched: set.patched, label: 'x', tarballs: empty })).rejects.toThrow(
      `@fixture+beta@2.3.4.patch: ${join(empty, 'fixture-beta-2.3.4.tgz')} is missing`,
    )
  })

  test('the build tool takes --tarballs, and no longer takes --source-commit', async () => {
    const set = await setWithTarballs()
    const out: string[] = []
    const base = ['--patches', set.patchSet, '--pristine', set.pristine, '--patched', set.patched, '--label', 'Fixture UI 1.0', '--tarballs', set.tarballs]
    expect(await buildManifestCommand(base, (l) => out.push(l))).toBe(0)
    const manifest = JSON.parse(readFileSync(join(set.patchSet, 'manifest.json'), 'utf8')) as Manifest
    expect('source' in manifest).toBe(false)
    expect(manifest.patches.every((p) => p.tarball?.integrity.startsWith('sha512-'))).toBe(true)
    out.length = 0
    expect(await buildManifestCommand([...base, '--source-commit', COMMIT], (l) => out.push(l))).toBe(2)
    expect(text(out)).toStartWith('build-manifest: unknown option "--source-commit"')
  })

  test('loadManifest refuses malformed provenance and any commit id', async () => {
    const set = await setWithTarballs()
    const good = await buildManifest({ patches: set.patchSet, pristine: set.pristine, patched: set.patched, label: 'x', tarballs: set.tarballs })
    const path = join(set.patchSet, 'manifest.json')
    await writeManifest(path, { ...good, source: { commit: COMMIT } } as Manifest)
    await expect(loadManifest(set.patchSet)).rejects.toThrow(`the patch set is damaged: ${path} records a source commit; this schema names no commit. Reinstall nuib.`)
    await writeManifest(path, { ...good, patches: good.patches.map((p, i) => (i === 0 ? { ...p, tarball: { ...p.tarball!, integrity: 'sha1-x' } } : p)) })
    await expect(loadManifest(set.patchSet)).rejects.toThrow(`an entry of ${path} is malformed ("${beta.name}")`)
  })
})

describe('verify and status name the provenance', () => {
  async function installedWithProvenance() {
    const f = await appFixture()
    const tarballs = join(f.scratch, 'tarballs')
    mkdirSync(tarballs, { recursive: true })
    for (const pkg of packages) packTarball(pkg, tarballs)
    await writeManifest(
      join(f.patchSet, 'manifest.json'),
      await buildManifest({ patches: f.patchSet, pristine: f.pristine, patched: f.patched, label: 'Fixture UI 1.0', tarballs }),
    )
    const manifest = await loadManifest(f.patchSet)
    const integrity = (name: string) => manifest.patches.find((p) => p.name === name)!.tarball!.integrity
    return { f, integrity }
  }

  const provenance = (integrity: (name: string) => string) => [
    `  ${beta.name}@${beta.version}: made against the npm tarball ${integrity(beta.name)}`,
    `  ${alpha.name}@${alpha.version}: made against the npm tarball ${integrity(alpha.name)}`,
  ]

  test('installed and correct', async () => {
    const { f, integrity } = await installedWithProvenance()
    expect(await install(f.context())).toBe(EXIT.ok)
    f.out.length = 0
    expect(await verify(f.context())).toBe(EXIT.ok)
    expect(text(f.out)).toBe(
      [`  ${beta.name}@${beta.version}: patched (1 file)`, `  ${alpha.name}@${alpha.version}: patched (4 files)`, ...provenance(integrity), 'nuib patches: the Fixture UI 1.0 patches are installed and verified.'].join('\n'),
    )
  })

  test('partial: the hand-edited file and the provenance', async () => {
    const { f, integrity } = await installedWithProvenance()
    expect(await install(f.context())).toBe(EXIT.ok)
    f.out.length = 0
    writeFileSync(join(f.copies[0]!.dir, 'index.js'), 'edited\n')
    expect(await verify(f.context())).toBe(EXIT.partial)
    expect(text(f.out)).toBe(
      [
        `  ${beta.name}@${beta.version}: patched (1 file)`,
        `  ${alpha.name}@${alpha.version}: PARTIAL, 1 of 4 files differ from the patched content: index.js`,
        ...provenance(integrity),
        'nuib patches: the Fixture UI 1.0 patches are partially applied. Reinstall the packages with: rm -rf node_modules && bun install',
      ].join('\n'),
    )
  })

  test('two stale .nitro/native copies: the provenance goes before the first closing line, not between them', async () => {
    const { f, integrity } = await installedWithProvenance()
    expect(await install(f.context())).toBe(EXIT.ok)
    f.out.length = 0
    const native = join(f.app, '.nitro/native', alpha.name)
    mkdirSync(native, { recursive: true })
    writeFileSync(join(native, 'Package.swift'), alpha.pristine['Package.swift']!)
    writeFileSync(join(native, 'index.js'), alpha.pristine['index.js']!)
    expect(await verify(f.context())).toBe(EXIT.prepareNeeded)
    expect(text(f.out)).toBe(
      [
        `  ${beta.name}@${beta.version}: patched (1 file)`,
        `  ${alpha.name}@${alpha.version}: patched (4 files)`,
        ...provenance(integrity),
        `nuib patches: .nitro/native/${alpha.name}/Package.swift is older than the installed patches. Run: nitro-ui prepare --clean`,
        `nuib patches: .nitro/native/${alpha.name}/index.js is older than the installed patches. Run: nitro-ui prepare --clean`,
      ].join('\n'),
    )
  })

  test('status prints the same lines and exits 0', async () => {
    const { f, integrity } = await installedWithProvenance()
    expect(await status(f.context())).toBe(EXIT.ok)
    expect(text(f.out)).toBe([...provenance(integrity), 'nuib patches: the Fixture UI 1.0 patches are not installed. Install them with: nuib patches install'].join('\n'))
  })
})
