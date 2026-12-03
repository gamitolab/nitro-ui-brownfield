import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DEFAULT_PATCH_SET } from '../commands'
import { loadManifest, MANIFEST_SCHEMA, sha256, touchedPaths } from '../manifest'
import { distributedPatch, isTestFile } from '../regenerate-set'

// The patch set this CLI ships (src/patches/set/): its patch files are the delivered cumulative patches minus the test
// files they add inside a package, and its manifest agrees with them and names no commit. The comparison
// needs the delivered patches, which are not part of this repository: set NUIB_PATCHES_SOURCE to the
// delivery directory (the one holding cumulative/), absolute or relative to the repository root. Without it, or when
// that directory is absent, that comparison is skipped and says why; the other tests always run.
// Regenerate the set with: bun src/patches/regenerate-set.ts --source <delivery directory>

const REPOSITORY = (() => {
  const result = Bun.spawnSync(['git', 'rev-parse', '--show-toplevel'], { cwd: import.meta.dir, stdout: 'pipe', stderr: 'pipe' })
  return result.exitCode === 0 ? result.stdout.toString().trim() : resolve(import.meta.dir, '../../../../..')
})()
const SOURCE = process.env.NUIB_PATCHES_SOURCE
const DELIVERED = SOURCE === undefined || SOURCE === '' ? undefined : join(resolve(REPOSITORY, SOURCE), 'cumulative')
const delivered = DELIVERED !== undefined && existsSync(DELIVERED)
const skipReason =
  DELIVERED === undefined ? 'NUIB_PATCHES_SOURCE is not set' : `${DELIVERED} is absent (NUIB_PATCHES_SOURCE=${SOURCE})`
const patchFiles = (dir: string) => readdirSync(dir).filter((f) => f.endsWith('.patch')).sort()

if (!delivered) console.log(`shipped-set: skipping the comparison with the delivered patches: ${skipReason}.`)

describe('shipped patch set', () => {
  test.skipIf(!delivered)(`patch files are the delivered cumulative patches minus the test files they add${delivered ? '' : ` (skipped: ${skipReason})`}`, () => {
    expect(patchFiles(DEFAULT_PATCH_SET)).toEqual(patchFiles(DELIVERED!))
    for (const file of patchFiles(DELIVERED!)) {
      const expected = sha256(distributedPatch(readFileSync(join(DELIVERED!, file), 'utf8')).text)
      expect({ file, sha256: sha256(readFileSync(join(DEFAULT_PATCH_SET, file))) }).toEqual({ file, sha256: expected })
    }
  })

  test('the set supports exactly one Nitro UI version, 0.3.0, for the five patched packages', async () => {
    const manifest = await loadManifest(DEFAULT_PATCH_SET)
    expect(manifest.label).toBe('Nitro UI 0.3.0')
    expect(manifest.patches.map((p) => `${p.name}@${p.version}`)).toEqual(['nitro-ui-bundler', 'nitro-ui-dev', 'nitro-ui-navigation', 'nitro-ui-renderer', 'nitro-ui-runtime'].map((n) => `${n}@0.3.0`))
  })

  test('no shipped patch adds a test file to a package', () => {
    for (const file of patchFiles(DEFAULT_PATCH_SET)) {
      const added = sections(readFileSync(join(DEFAULT_PATCH_SET, file), 'utf8')).filter((s) => s.added && isTestFile(s.path)).map((s) => s.path)
      expect({ file, added }).toEqual({ file, added: [] })
    }
  })

  test('no shipped file names a commit of this repository (the 40-digit ids in it are blob ids and tarball sha1s)', () => {
    const ids = new Set<string>()
    for (const file of readdirSync(DEFAULT_PATCH_SET)) for (const id of readFileSync(join(DEFAULT_PATCH_SET, file), 'utf8').match(/\b[0-9a-f]{40}\b/g) ?? []) ids.add(id)
    const check = Bun.spawnSync(['git', 'cat-file', '--batch-check=%(objectname) %(objecttype)'], { cwd: import.meta.dir, stdin: new TextEncoder().encode([...ids].join('\n') + '\n'), stdout: 'pipe', stderr: 'pipe' })
    if (check.exitCode !== 0) return console.log(`shipped-set: not in a git checkout, the commit check is skipped: ${check.stderr.toString().trim()}`)
    expect(check.stdout.toString().split('\n').filter((l) => l.endsWith(' commit'))).toEqual([])
  })

  test('the manifest loads (every patch matches its sha256), lists exactly the patch files of the set and records no commit', async () => {
    const manifest = await loadManifest(DEFAULT_PATCH_SET)
    expect(manifest.schema).toBe(MANIFEST_SCHEMA)
    expect(readdirSync(DEFAULT_PATCH_SET).sort()).toEqual([...manifest.patches.map((p) => p.file), 'manifest.json'].sort())
    expect(Object.keys(JSON.parse(readFileSync(join(DEFAULT_PATCH_SET, 'manifest.json'), 'utf8')))).toEqual(['schema', 'label', 'patches'])
    for (const entry of manifest.patches) {
      expect(entry.file).toBe(`${entry.name.replace('/', '+')}@${entry.version}.patch`)
      expect(entry.tarball?.integrity).toMatch(/^sha512-/)
    }
  })

  test('per patch, the manifest file hashes agree with the patch text', async () => {
    const manifest = await loadManifest(DEFAULT_PATCH_SET)
    for (const entry of manifest.patches) {
      const patch = readFileSync(join(DEFAULT_PATCH_SET, entry.file), 'utf8')
      expect({ file: entry.file, paths: Object.keys(entry.files).sort() }).toEqual({ file: entry.file, paths: touchedPaths(patch, entry.file) })
      for (const section of sections(patch)) {
        const hashes = entry.files[section.path]!
        const where = `${entry.file}: ${section.path}`
        // A file the patch adds has no "before"; a file it deletes has no "after"; any other file has both, different.
        expect({ where, before: hashes.before === null }).toEqual({ where, before: section.added })
        expect({ where, after: hashes.after === null }).toEqual({ where, after: section.deleted })
        if (!section.added && !section.deleted) expect({ where, same: hashes.before === hashes.after }).toEqual({ where, same: false })
        // The content of an added file is entirely in the patch, so its "after" hash can be recomputed.
        if (section.added) expect({ where, after: sha256(section.addedContent!) }).toEqual({ where, after: hashes.after! })
      }
    }
  })
})

interface Section {
  path: string
  added: boolean
  deleted: boolean
  /** For an added file, its content rebuilt from the "+" lines. */
  addedContent?: string
}

function sections(patch: string): Section[] {
  const result: Section[] = []
  for (const chunk of patch.split(/^(?=diff --git )/m).filter((c) => c.startsWith('diff --git '))) {
    const lines = chunk.split('\n')
    const path = /^diff --git a\/(.+) b\/(.+)$/.exec(lines[0]!)![2]!
    const added = lines.some((l) => l.startsWith('new file mode '))
    const deleted = lines.some((l) => l.startsWith('deleted file mode '))
    const section: Section = { path, added, deleted }
    if (added) {
      const body: string[] = []
      let noNewline = false
      let inHunk = false
      for (const line of lines) {
        if (line.startsWith('@@ ')) inHunk = true
        else if (inHunk && line.startsWith('+')) body.push(line.slice(1))
        else if (inHunk && line.startsWith('\\ No newline at end of file')) noNewline = true
      }
      section.addedContent = body.join('\n') + (noNewline || body.length === 0 ? '' : '\n')
    }
    result.push(section)
  }
  return result
}
