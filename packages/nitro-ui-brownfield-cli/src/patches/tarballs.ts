// Maintainer helpers: fetch the exact npm tarballs a patch set was made against, check their hashes, unpack them
// and apply the patches with git apply. Used by regenerate-set.ts and by the integration suite. The commands that
// run in a user's app (commands.ts) never import this file.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tarballFileName, tarballHashes, type TarballHashes } from './manifest'
import { spawnTextSync } from '../spawn'

export const NPM_REGISTRY = 'https://registry.npmjs.org'

/** The registry URL of a tarball: `<registry>/<name>/-/<name without scope>-<version>.tgz`. */
export const tarballUrl = (name: string, version: string, registry = NPM_REGISTRY) => `${registry}/${name}/-/${name.split('/').at(-1)}-${version}.tgz`

/**
 * Puts the tarball of name@version into dir (npm pack file name). Copies it from `from` when given (offline),
 * otherwise downloads it from the registry. An existing file in dir is kept.
 */
export async function fetchTarball(name: string, version: string, dir: string, from?: string): Promise<string> {
  const path = join(dir, tarballFileName(name, version))
  if (existsSync(path)) return path
  mkdirSync(dir, { recursive: true })
  if (from !== undefined) {
    const source = join(from, tarballFileName(name, version))
    if (!existsSync(source)) throw new Error(`${source} is missing`)
    cpSync(source, path)
    return path
  }
  const url = tarballUrl(name, version)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`download ${url}: HTTP ${response.status}`)
  writeFileSync(path, new Uint8Array(await response.arrayBuffer()))
  return path
}

/** The fields of `expected` that the tarball at path does not match, as "field: expected X, got Y" lines. */
export function tarballMismatches(path: string, expected: Partial<TarballHashes>): string[] {
  const actual = tarballHashes(readFileSync(path))
  return (Object.keys(expected) as (keyof TarballHashes)[]).filter((k) => expected[k] !== actual[k]).map((k) => `${k}: expected ${expected[k]}, got ${actual[k]}`)
}

/** Unpacks a tarball's single top-level directory (npm uses `package/`) to `into`. */
export function unpackTarball(path: string, into: string) {
  mkdirSync(dirname(into), { recursive: true })
  const work = mkdtempSync(join(dirname(into), '.unpack-'))
  try {
    unpackInto(path, work, into)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

function unpackInto(path: string, work: string, into: string) {
  const tar = spawnTextSync(['tar', '-xzf', path, '-C', work])
  if (tar.status !== 0) throw new Error(`cannot unpack ${path}: ${tar.stderr.trim()}`)
  const top = readdirSync(work)
  if (top.length !== 1) throw new Error(`${path} does not hold one top-level directory`)
  cpSync(join(work, top[0]!), into, { recursive: true })
}

/** Applies a git-style patch to dir with git apply (no fuzz), outside any repository. */
export function gitApply(dir: string, patchPath: string) {
  const apply = spawnTextSync(['git', '-c', 'core.autocrlf=false', 'apply', '--whitespace=nowarn', patchPath], {
    cwd: dir,
    env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(dir), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  })
  if (apply.status !== 0) throw new Error(`git apply ${patchPath} in ${dir} failed: ${apply.stderr.trim()}`)
}

export interface PatchTarget {
  name: string
  version: string
  /** The patch file to apply. */
  patch: string
  /** Hashes the tarball must have; any mismatch stops before unpacking. */
  expected: Partial<TarballHashes>
}

export interface Trees {
  tarballs: string
  pristine: string
  patched: string
}

/**
 * For every target: fetches its tarball into <scratch>/tarballs, checks it against `expected` (stops on the first
 * mismatch, naming it), unpacks it to <scratch>/pristine/<name>, and builds <scratch>/patched/<name> with git apply.
 */
export async function buildTrees(targets: PatchTarget[], scratch: string, from?: string, log: (line: string) => void = () => {}): Promise<Trees> {
  const trees: Trees = { tarballs: join(scratch, 'tarballs'), pristine: join(scratch, 'pristine'), patched: join(scratch, 'patched') }
  for (const target of targets) {
    const path = await fetchTarball(target.name, target.version, trees.tarballs, from)
    const mismatches = tarballMismatches(path, target.expected)
    if (mismatches.length > 0) throw new Error(`${target.name}@${target.version}: the tarball ${path} does not match the recorded checksums:\n  ${mismatches.join('\n  ')}`)
    log(`${target.name}@${target.version}: tarball ${tarballHashes(readFileSync(path)).sha256} matches (${Object.keys(target.expected).join(', ')})`)
    unpackTarball(path, join(trees.pristine, target.name))
    unpackTarball(path, join(trees.patched, target.name))
    gitApply(join(trees.patched, target.name), target.patch)
  }
  return trees
}
