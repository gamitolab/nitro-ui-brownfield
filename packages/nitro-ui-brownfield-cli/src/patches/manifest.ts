// The patch set: a directory holding `manifest.json` and the patch files it lists. The manifest names every
// package, its exact supported version, its patch file with its sha256, and the sha256 of every file the patch
// touches before and after applying it (null: the file is absent). Nothing else in this module names a package.
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { spawnTextSync } from '../spawn'

export const MANIFEST_SCHEMA = 'nuib.nitro-ui-patches/1'

export interface FileHashes {
  before: string | null
  after: string | null
}

/** The npm tarball a patch was made against: as npm publishes it (`dist.shasum`, `dist.integrity`) plus its sha256. */
export interface TarballHashes {
  sha256: string
  sha1: string
  /** `sha512-<base64>`, the form of `dist.integrity` and of bun.lock. */
  integrity: string
}

export interface PatchEntry {
  name: string
  version: string
  /** File name of the patch, next to manifest.json. */
  file: string
  sha256: string
  /** The tarball the patch was made against (optional: older manifests do not record it). */
  tarball?: TarballHashes
  /** Every path the patch touches, relative to the package root. */
  files: Record<string, FileHashes>
}

export interface Manifest {
  schema: typeof MANIFEST_SCHEMA
  /** How messages name the patch set, for example "Nitro UI 0.3.0". */
  label: string
  /** Provenance is the exact versions, the tarball checksums and the sha256 of each patch file: no commit id. */
  patches: PatchEntry[]
}

/** An expected failure: the message is for the user, the code is the exit code. */
export class PatchError extends Error {
  constructor(
    message: string,
    readonly code: number,
  ) {
    super(message)
  }
}

export const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')

export function hashFile(path: string): string | null {
  try {
    if (!statSync(path).isFile()) return null
  } catch {
    return null
  }
  return sha256(readFileSync(path))
}

const HEX = /^[0-9a-f]{64}$/
const SHA1 = /^[0-9a-f]{40}$/
const INTEGRITY = /^sha512-[A-Za-z0-9+/]{86}==$/

const validTarball = (t: unknown) =>
  t === undefined || (typeof t === 'object' && t !== null && HEX.test((t as TarballHashes).sha256 ?? '') && SHA1.test((t as TarballHashes).sha1 ?? '') && INTEGRITY.test((t as TarballHashes).integrity ?? ''))

/** The file name `npm pack` gives a package's tarball: `@scope/name` becomes `scope-name-<version>.tgz`. */
export const tarballFileName = (name: string, version: string) => `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`

/** sha256, sha1 and the npm integrity string of a tarball's bytes. */
export function tarballHashes(bytes: Uint8Array): TarballHashes {
  return {
    sha256: createHash('sha256').update(bytes).digest('hex'),
    sha1: createHash('sha1').update(bytes).digest('hex'),
    integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
  }
}
const FILE_NAME = /^[^/\\]+\.patch$/

export async function loadManifest(patchSet: string): Promise<Manifest & { sha256: string }> {
  const path = join(patchSet, 'manifest.json')
  if (!existsSync(path)) throw new PatchError(`this nuib build ships no Nitro UI patch set (${path} is missing).`, 1)
  const raw = await readFile(path, 'utf8')
  const damaged = (what: string): never => {
    throw new PatchError(`the patch set is damaged: ${what}. Reinstall nuib.`, 1)
  }
  let manifest: Manifest
  try {
    manifest = JSON.parse(raw) as Manifest
  } catch {
    return damaged(`${path} is not JSON`)
  }
  if (manifest.schema !== MANIFEST_SCHEMA) damaged(`${path} has schema ${JSON.stringify(manifest.schema)}, expected ${MANIFEST_SCHEMA}`)
  if (typeof manifest.label !== 'string' || !Array.isArray(manifest.patches) || manifest.patches.length === 0) damaged(`${path} has no label or no patches`)
  if ('source' in manifest) damaged(`${path} records a source commit; this schema names no commit`)
  const keys = new Set<string>()
  for (const entry of manifest.patches) {
    const ok =
      typeof entry.name === 'string' &&
      typeof entry.version === 'string' &&
      FILE_NAME.test(entry.file ?? '') &&
      HEX.test(entry.sha256 ?? '') &&
      validTarball(entry.tarball) &&
      typeof entry.files === 'object' &&
      Object.entries(entry.files).every(([p, h]) => !p.split('/').includes('..') && !p.startsWith('/') && [h.before, h.after].every((x) => x === null || HEX.test(x)))
    if (!ok) damaged(`an entry of ${path} is malformed (${JSON.stringify(entry.name)})`)
    const key = `${entry.name}@${entry.version}`
    if (keys.has(key)) damaged(`${key} is listed twice`)
    keys.add(key)
    const hash = hashFile(join(patchSet, entry.file))
    if (hash !== entry.sha256) throw new PatchError(`the patch set is damaged: ${entry.file} does not match its sha256 in manifest.json. Reinstall nuib.`, 1)
  }
  return { ...manifest, sha256: sha256(raw) }
}

export async function writeManifest(path: string, manifest: Manifest) {
  await writeFile(path, JSON.stringify(manifest, null, 2) + '\n')
}

/** Paths a git-style patch touches, from its `diff --git a/<old> b/<new>` headers (both sides of a rename). */
export function touchedPaths(patch: string, file: string): string[] {
  const paths = new Set<string>()
  for (const line of patch.split('\n')) {
    if (!line.startsWith('diff --git ')) continue
    const match = /^diff --git a\/(.+) b\/(.+)$/.exec(line.replace(/\r$/, ''))
    if (match === null) throw new Error(`${file}: cannot read the header "${line}" (quoted or prefix-less paths are not supported; make the patch with git diff --src-prefix=a/ --dst-prefix=b/)`)
    paths.add(match[1]!)
    paths.add(match[2]!)
  }
  if (paths.size === 0) throw new Error(`${file}: no "diff --git" headers; make the patch with git diff`)
  return [...paths].sort()
}

function listFiles(root: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)))
    .filter((p) => !basename(p).startsWith('.bun-tag-'))
    .sort()
}

export interface BuildOptions {
  /** Directory of `<name>@<version>.patch` files (a scoped name writes "/" as "+"). */
  patches: string
  /** node_modules-like directories: `<root>/<name>/package.json` for every patched package. */
  pristine: string
  patched: string
  label: string
  /** Directory of the npm tarballs (`npm pack` file names). When given, each tarball must unpack to the pristine
   * tree, and its hashes are recorded. */
  tarballs?: string
}

/**
 * Builds the manifest and checks, for every patch, that the pristine tree plus the patch (applied with git apply)
 * is exactly the patched tree.
 */
export async function buildManifest(options: BuildOptions): Promise<Manifest> {
  const files = readdirSync(options.patches).filter((f) => f.endsWith('.patch')).sort()
  if (files.length === 0) throw new Error(`no .patch files in ${options.patches}`)
  const patches: PatchEntry[] = []
  for (const file of files) {
    const match = /^(.+)@([^@]+)\.patch$/.exec(file)
    if (match === null) throw new Error(`${file}: name it <package>@<version>.patch`)
    const name = match[1]!.replace('+', '/')
    const pristineDir = join(options.pristine, name)
    const patchedDir = join(options.patched, name)
    for (const dir of [pristineDir, patchedDir]) {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: string; version?: string }
      if (pkg.name !== name || pkg.version !== match[2]) throw new Error(`${file}: ${dir}/package.json is ${pkg.name}@${pkg.version}, expected ${name}@${match[2]}`)
    }
    const patchPath = resolve(options.patches, file)
    const patch = readFileSync(patchPath, 'utf8')
    const touched = touchedPaths(patch, file)
    const work = mkdtempSync(join(tmpdir(), 'nuib-manifest-'))
    try {
      cpSync(pristineDir, work, { recursive: true })
      const apply = spawnTextSync(['git', '-c', 'core.autocrlf=false', 'apply', '--whitespace=nowarn', patchPath], {
        cwd: work,
        env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(work) },
      })
      if (apply.status !== 0) throw new Error(`${file}: git apply on the pristine tree failed: ${apply.stderr.trim()}`)
      const differ = [...new Set([...listFiles(work), ...listFiles(patchedDir)])].filter((p) => hashFile(join(work, p)) !== hashFile(join(patchedDir, p)))
      if (differ.length > 0) throw new Error(`${file}: the pristine tree plus the patch differs from the patched tree in: ${differ.join(', ')}`)
      const changed = [...new Set([...listFiles(pristineDir), ...listFiles(patchedDir)])].filter((p) => hashFile(join(pristineDir, p)) !== hashFile(join(patchedDir, p)))
      const untracked = changed.filter((p) => !touched.includes(p))
      if (untracked.length > 0) throw new Error(`${file}: files changed but not named in the patch headers: ${untracked.join(', ')}`)
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
    const tarball = options.tarballs === undefined ? undefined : checkTarball(options.tarballs, name, match[2]!, pristineDir, file)
    patches.push({
      name,
      version: match[2]!,
      file,
      sha256: sha256(readFileSync(patchPath)),
      ...(tarball === undefined ? {} : { tarball }),
      files: Object.fromEntries(touched.map((p) => [p, { before: hashFile(join(pristineDir, p)), after: hashFile(join(patchedDir, p)) }])),
    })
  }
  return { schema: MANIFEST_SCHEMA, label: options.label, patches }
}

/** Hashes the tarball of name@version and checks that it unpacks to exactly the pristine tree. */
function checkTarball(dir: string, name: string, version: string, pristineDir: string, file: string): TarballHashes {
  const path = join(dir, tarballFileName(name, version))
  if (!existsSync(path)) throw new Error(`${file}: ${path} is missing`)
  const work = mkdtempSync(join(tmpdir(), 'nuib-tarball-'))
  try {
    const tar = spawnTextSync(['tar', '-xzf', path, '-C', work])
    if (tar.status !== 0) throw new Error(`${file}: cannot unpack ${path}: ${tar.stderr.trim()}`)
    const top = readdirSync(work)
    if (top.length !== 1) throw new Error(`${file}: ${path} does not hold one top-level directory`)
    const unpacked = join(work, top[0]!)
    const differ = [...new Set([...listFiles(unpacked), ...listFiles(pristineDir)])].filter((p) => hashFile(join(unpacked, p)) !== hashFile(join(pristineDir, p)))
    if (differ.length > 0) throw new Error(`${file}: the tarball ${basename(path)} differs from the pristine tree in: ${differ.join(', ')}`)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
  return tarballHashes(readFileSync(path))
}
