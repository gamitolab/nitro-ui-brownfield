import { describe, expect, test } from 'bun:test'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadManifest, sha256, tarballFileName, tarballHashes } from '../manifest'
import { distributedPatch, isTestFile, parseTarballTable, parseTarballTsv, regenerateSet } from '../regenerate-set'
import { alpha, beta, patchFileName, patchSetFixture, writeTree, type FakePackage } from './fixture'

// The maintainer tool that rebuilds the shipped patch set from the delivered patches: checks each npm tarball against
// the checksums the delivery records (tarballs-<version>.tsv and the README table; stops on a mismatch), removes the
// test files a patch adds inside the package, checks that the distributed patch still applies with git
// apply and gives the delivered tree minus those files, and builds the manifest from it, with the tarball hashes and
// no commit id. Offline here: fake packages and tarballs from a directory.

/** A package whose patch adds test files, adds a source file, and changes a stock test file it ships. */
const gamma: FakePackage = {
  name: 'fixture-gamma',
  version: '3.0.0',
  pristine: { 'src/index.ts': 'export const g = 1\n', 'android/src/test/java/StockTest.kt': 'class StockTest { val host = "old" }\n' },
  patched: {
    'src/index.ts': 'export const g = 2\n',
    'src/real.ts': 'export const real = true\n',
    'src/index.test.ts': 'test("g", () => {})\n',
    'src/socket.spec.js': 'it("works", () => {})\n',
    '__tests__/helper.ts': 'export const helper = 1\n',
    'android/src/test/java/StockTest.kt': 'class StockTest { val host = "new" }\n',
  },
}
const list = [alpha, beta, gamma]

function pack(pkg: FakePackage, into: string) {
  const stage = mkdtempSync(join(into, 'pack-'))
  writeTree(join(stage, 'package'), pkg, pkg.pristine)
  const path = join(into, tarballFileName(pkg.name, pkg.version))
  const tar = Bun.spawnSync(['tar', '-czf', path, '-C', stage, 'package'])
  if (tar.exitCode !== 0) throw new Error(tar.stderr.toString())
  return path
}

const readmeRow = (pkg: FakePackage, bytes: Uint8Array) => {
  const h = tarballHashes(bytes)
  return `| \`${pkg.name}@${pkg.version}\` | \`${h.sha256}\` | \`${h.sha1}\` | \`${h.integrity}\` |`
}
const tsvRow = (pkg: FakePackage, bytes: Uint8Array) => {
  const h = tarballHashes(bytes)
  return [tarballFileName(pkg.name, pkg.version), String(bytes.length), h.sha256, h.sha1, h.integrity].join('\t')
}

interface DeliveryEdits {
  readme?: (rows: string[]) => string[]
  tsv?: (rows: string[]) => string[] | null
}

/** A delivery directory: README.md with the tarball table, tarballs-x.tsv, cumulative/*.patch. Not a git repository. */
async function delivery(edits: DeliveryEdits = {}) {
  const set = await patchSetFixture(list)
  const tarballs = join(set.scratch, 'tarballs')
  mkdirSync(tarballs)
  const bytes = list.map((pkg) => readFileSync(pack(pkg, tarballs)))
  const source = join(set.scratch, 'delivery')
  mkdirSync(join(source, 'cumulative'), { recursive: true })
  for (const pkg of list) cpSync(join(set.patchSet, patchFileName(pkg)), join(source, 'cumulative', patchFileName(pkg)))
  const readmeRows = (edits.readme ?? ((r) => r))(list.map((pkg, i) => readmeRow(pkg, bytes[i]!)))
  writeFileSync(
    join(source, 'README.md'),
    ['# Patches', '', '| Package | sha256 of the tarball | sha1 (`dist.shasum`) | integrity (`dist.integrity`) |', '| --- | --- | --- | --- |', ...readmeRows, ''].join('\n'),
  )
  const tsvRows = (edits.tsv ?? ((r) => r))(list.map((pkg, i) => tsvRow(pkg, bytes[i]!)))
  if (tsvRows !== null) writeFileSync(join(source, 'tarballs-fixture.tsv'), ['tarball\tbytes\tsha256(local)\tsha1(npm dist.shasum)\tintegrity(npm dist.integrity)', ...tsvRows, ''].join('\n'))
  return { ...set, tarballs, source, out: join(set.scratch, 'out'), work: mkdtempSync(join(tmpdir(), 'nuib-regenerate-test-')) }
}

const regenerate = (d: Awaited<ReturnType<typeof delivery>>, lines: string[] = [], scratch = d.work) =>
  regenerateSet({ source: d.source, out: d.out, scratch, tarballs: d.tarballs, label: 'Fixture UI 1.0', log: (l) => lines.push(l) })

describe('the distribution filter: test files a patch adds inside the package', () => {
  test('a test file is under a test directory (test, tests, __tests__) or named *.test.* or *.spec.*', () => {
    for (const path of ['src/dev.test.ts', 'src/socketURL.test.ts', 'a/b.spec.js', '__tests__/x.ts', 'tests/x.ts', 'android/src/test/java/X.kt']) expect({ path, test: isTestFile(path) }).toEqual({ path, test: true })
    for (const path of ['src/dev.ts', 'src/testing.ts', 'src/latest/x.ts', 'contest.ts', 'Sources/Test.swift']) expect({ path, test: isTestFile(path) }).toEqual({ path, test: false })
  })

  test('removes the sections that add a test file and keeps every other section byte for byte, a changed stock test included', async () => {
    const set = await patchSetFixture([gamma])
    const delivered = readFileSync(join(set.patchSet, patchFileName(gamma)), 'utf8')
    const { text, removed } = distributedPatch(delivered)
    expect(removed).toEqual(['__tests__/helper.ts', 'src/index.test.ts', 'src/socket.spec.js'])
    const kept = delivered.split(/^(?=diff --git )/m).filter((s) => !removed.some((r) => s.startsWith(`diff --git a/${r} b/${r}\n`)))
    expect(text).toBe(kept.join(''))
    expect(text).toContain('diff --git a/android/src/test/java/StockTest.kt b/android/src/test/java/StockTest.kt\n')
    expect(text).toContain('diff --git a/src/real.ts b/src/real.ts\n')
  })

  test('a patch with nothing to remove is returned unchanged', async () => {
    const set = await patchSetFixture([alpha])
    const delivered = readFileSync(join(set.patchSet, patchFileName(alpha)), 'utf8')
    expect(distributedPatch(delivered)).toEqual({ text: delivered, removed: [] })
  })
})

describe('regenerate-set', () => {
  test('parses the tarball table of the delivery README and the tarballs TSV', () => {
    const table = parseTarballTable('| Package | a | b | c |\n| --- | --- | --- | --- |\n| `x@1.0.0` | `' + 'a'.repeat(64) + '` | `' + 'b'.repeat(40) + '` | `sha512-' + 'C'.repeat(86) + '==` |\n')
    expect(table).toEqual({ 'x@1.0.0': { sha256: 'a'.repeat(64), sha1: 'b'.repeat(40), integrity: `sha512-${'C'.repeat(86)}==` } })
    const tsv = parseTarballTsv('tarball\tbytes\tsha256(local)\tsha1\tintegrity\nx-1.0.0.tgz\t12\t' + 'a'.repeat(64) + '\t' + 'b'.repeat(40) + '\tsha512-' + 'C'.repeat(86) + '==\n')
    expect(tsv).toEqual({ 'x-1.0.0.tgz': { sha256: 'a'.repeat(64), sha1: 'b'.repeat(40), integrity: `sha512-${'C'.repeat(86)}==` } })
  })

  test('ships the delivered patches minus the test files they add, with a manifest that follows them and names no commit; a second run gives the same bytes', async () => {
    const d = await delivery()
    const lines: string[] = []
    await regenerate(d, lines)
    expect(readdirSync(d.out).sort()).toEqual(['@fixture+beta@2.3.4.patch', 'fixture-alpha@1.0.0.patch', 'fixture-gamma@3.0.0.patch', 'manifest.json'])
    for (const pkg of list) {
      const delivered = readFileSync(join(d.source, 'cumulative', patchFileName(pkg)), 'utf8')
      expect(readFileSync(join(d.out, patchFileName(pkg)), 'utf8')).toBe(distributedPatch(delivered).text)
    }
    const manifest = await loadManifest(d.out)
    expect('source' in manifest).toBe(false)
    expect(Object.keys(manifest.patches.find((p) => p.name === gamma.name)!.files).sort()).toEqual(['android/src/test/java/StockTest.kt', 'src/index.ts', 'src/real.ts'])
    for (const entry of manifest.patches) expect(entry.tarball).toEqual(tarballHashes(readFileSync(join(d.tarballs, tarballFileName(entry.name, entry.version)))))
    expect(lines).toContain('fixture-gamma@3.0.0: removed from the distributed patch (test files the patch adds): __tests__/helper.ts, src/index.test.ts, src/socket.spec.js')
    expect(lines.join('\n')).not.toMatch(/commit/)
    const first = readFileSync(join(d.out, 'manifest.json'))
    await regenerate(d, [], mkdtempSync(join(tmpdir(), 'nuib-regenerate-test-')))
    expect(readFileSync(join(d.out, 'manifest.json'))).toEqual(first)
    expect(sha256(readFileSync(join(d.out, 'manifest.json'), 'utf8'))).toBe(sha256(first))
  })

  test('stops on a tarball whose sha256 is not the one in tarballs-<version>.tsv, and writes nothing', async () => {
    const d = await delivery({ readme: (rows) => rows.slice(1), tsv: (rows) => rows.map((r, i) => (i === 0 ? r.replace(/\t[0-9a-f]{64}\t/, `\t${'0'.repeat(64)}\t`) : r)) })
    await expect(regenerate(d)).rejects.toThrow(`fixture-alpha@1.0.0: the tarball ${join(d.work, 'tarballs', 'fixture-alpha-1.0.0.tgz')} does not match the recorded checksums:\n  sha256: expected ${'0'.repeat(64)}, got`)
    expect(existsSync(d.out)).toBe(false)
  })

  test('stops when the README and the TSV record different checksums for one tarball', async () => {
    const d = await delivery({ readme: (rows) => rows.map((r, i) => (i === 1 ? r.replace(/\| `[0-9a-f]{64}` \|/, `| \`${'1'.repeat(64)}\` |`) : r)) })
    await expect(regenerate(d)).rejects.toThrow(`@fixture/beta@2.3.4: ${join(d.source, 'README.md')} and ${join(d.source, 'tarballs-fixture.tsv')} record different checksums`)
    expect(existsSync(d.out)).toBe(false)
  })

  test('refuses a patch with no recorded checksums', async () => {
    const d = await delivery({ readme: (rows) => rows.slice(1), tsv: () => null })
    await expect(regenerate(d)).rejects.toThrow(`${d.source} records no tarball checksums for fixture-alpha@1.0.0 (README.md table or tarballs-*.tsv)`)
  })

  test('stops when removing the test files leaves a patch that no longer applies', async () => {
    const d = await delivery()
    // A later section that changes a file the removed section adds: it cannot apply once that section is gone.
    const path = join(d.source, 'cumulative', patchFileName(gamma))
    const extra = 'diff --git a/src/index.test.ts b/src/index.test.ts\nindex 0000001..0000002 100644\n--- a/src/index.test.ts\n+++ b/src/index.test.ts\n@@ -1 +1 @@\n-test("g", () => {})\n+test("g2", () => {})\n'
    writeFileSync(path, readFileSync(path, 'utf8') + extra)
    await expect(regenerate(d)).rejects.toThrow('fixture-gamma@3.0.0.patch: git apply on the pristine tree failed')
    expect(existsSync(d.out)).toBe(false)
  })

  test('beta stays a plain copy: no test files, same bytes', async () => {
    const d = await delivery()
    await regenerate(d)
    expect(readFileSync(join(d.out, patchFileName(beta)))).toEqual(readFileSync(join(d.source, 'cumulative', patchFileName(beta))))
  })
})
