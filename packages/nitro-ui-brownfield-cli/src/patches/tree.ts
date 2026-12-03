// What is installed in the app: every copy of a package in node_modules (hoisted, nested, or Bun's isolated store
// node_modules/.bun/<name>@<version>+<hash>/node_modules/<name>), and how its files compare with the manifest.
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { hashFile, type PatchEntry } from './manifest'

export interface InstalledCopy {
  dir: string
  version: string
}

function readVersion(dir: string, name: string): string | undefined {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: string; version?: string }
    return pkg.name === name && typeof pkg.version === 'string' ? pkg.version : undefined
  } catch {
    return undefined
  }
}

const list = (dir: string) => {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/**
 * The text of the app's bun.lock when it has a `packages` section, else undefined. Bun does not remove an isolated
 * store entry (node_modules/.bun/<name>@<version>+<hash>) when an upgrade drops that version, so a store entry counts
 * as installed only when bun.lock still lists `"<name>@<version>"`.
 */
function lockText(app: string): string | undefined {
  try {
    const text = readFileSync(join(app, 'bun.lock'), 'utf8')
    return text.includes('"packages"') ? text : undefined
  } catch {
    return undefined
  }
}

export function installedCopies(app: string, name: string): InstalledCopy[] {
  const modules = join(app, 'node_modules')
  const candidates = [join(modules, name)]
  const encoded = name.replace('/', '+')
  const lock = lockText(app)
  const store = new Set<string>()
  for (const entry of list(join(modules, '.bun'))) {
    if (!entry.startsWith(`${encoded}@`)) continue
    const dir = join(modules, '.bun', entry, 'node_modules', name)
    candidates.push(dir)
    store.add(dir)
  }
  for (const entry of list(modules)) {
    if (entry === '.bun' || entry === '.bin') continue
    const parents = entry.startsWith('@') ? list(join(modules, entry)).map((child) => join(entry, child)) : [entry]
    for (const parent of parents) candidates.push(join(modules, parent, 'node_modules', name))
  }
  const seen = new Set<string>()
  const copies: InstalledCopy[] = []
  for (const candidate of candidates) {
    if (!existsSync(join(candidate, 'package.json'))) continue
    const real = realpathSync(candidate)
    if (seen.has(real)) continue
    seen.add(real)
    const version = readVersion(candidate, name)
    if (version === undefined) continue
    if (store.has(candidate) && lock !== undefined && !lock.includes(`"${name}@${version}"`)) continue
    copies.push({ dir: candidate, version })
  }
  return copies
}

export type CopyState = { kind: 'patched' } | { kind: 'original' } | { kind: 'partial'; differ: string[] }

/** Compares a copy with the manifest: all files as after the patch, all as before, or a mix (which files differ). */
export function copyState(dir: string, entry: PatchEntry, want: 'after' | 'before' = 'after'): CopyState {
  const paths = Object.keys(entry.files)
  const hashes = paths.map((p) => hashFile(join(dir, p)))
  const differAfter = paths.filter((p, i) => hashes[i] !== entry.files[p]!.after)
  const differBefore = paths.filter((p, i) => hashes[i] !== entry.files[p]!.before)
  if (differAfter.length === 0) return { kind: 'patched' }
  if (differBefore.length === 0) return { kind: 'original' }
  return { kind: 'partial', differ: want === 'after' ? differAfter : differBefore }
}

/**
 * Files the Nitro UI CLI copied into .nitro/native/<name>/ (not linked) that no longer match the installed tree.
 * Entries that are symlinks into node_modules always follow the tree, so only real files and directories count.
 */
export function stalePreparedFiles(app: string, entry: PatchEntry, want: 'after' | 'before'): string[] {
  const native = join(app, '.nitro/native', entry.name)
  if (!existsSync(native)) return []
  const stale: string[] = []
  for (const [path, hashes] of Object.entries(entry.files)) {
    const top = join(native, path.split('/')[0]!)
    let linked = true
    try {
      linked = lstatSync(top).isSymbolicLink()
    } catch {
      continue
    }
    if (linked) continue
    const copy = join(native, path)
    if (hashFile(copy) !== hashes[want]) stale.push(`.nitro/native/${entry.name}/${path}`)
  }
  return stale
}

/** An installed package: where it is (and its real path), what it is, what it depends on and where it is published from. */
export interface InstalledPackage {
  dir: string
  real: string
  name: string
  version: string
  dependencies: string[]
  /** The normalized repository URL its package.json names, if any (see repositoryKey). */
  repository?: string
}

/**
 * A repository URL in one comparable form: lower case, no `git+` or protocol, no `git@host:`, no `.git`, no trailing
 * slash. `git+https://github.com/a/b.git`, `https://github.com/A/b` and `github:a/b` all give `github.com/a/b`.
 */
export function repositoryKey(repository: unknown): string | undefined {
  const url = typeof repository === 'string' ? repository : typeof repository === 'object' && repository !== null ? (repository as { url?: unknown }).url : undefined
  if (typeof url !== 'string' || url.trim() === '') return undefined
  return url
    .trim()
    .toLowerCase()
    .replace(/^git\+/, '')
    .replace(/^[a-z]+:\/\/(?:[^@/]+@)?/, '')
    .replace(/^git@([^:]+):/, '$1/')
    .replace(/^github:/, 'github.com/')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '')
}

/** The installed package in dir (package.json name and version), or undefined. */
export function readInstalled(dir: string): InstalledPackage | undefined {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Record<string, unknown>
    if (typeof pkg.name !== 'string' || typeof pkg.version !== 'string') return undefined
    const names = new Set<string>()
    for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
      const map = pkg[field]
      if (typeof map === 'object' && map !== null) for (const name of Object.keys(map)) names.add(name)
    }
    return { dir, real: realpathSync(dir), name: pkg.name, version: pkg.version, dependencies: [...names], repository: repositoryKey(pkg.repository) }
  } catch {
    return undefined
  }
}

/** The package directories directly inside a node_modules directory (scoped ones included). */
function packageDirs(modules: string): string[] {
  const dirs: string[] = []
  for (const entry of list(modules)) {
    if (entry.startsWith('.')) continue
    if (entry.startsWith('@')) for (const child of list(join(modules, entry))) dirs.push(join(modules, entry, child))
    else dirs.push(join(modules, entry))
  }
  return dirs
}

/** Every installed package: hoisted, nested at any depth, and in Bun's isolated store. One entry per real path. */
export function installedPackages(app: string): InstalledPackage[] {
  const modules = join(app, 'node_modules')
  const seen = new Set<string>()
  const found: InstalledPackage[] = []
  const visit = (dir: string, depth: number) => {
    const pkg = readInstalled(dir)
    if (pkg === undefined || seen.has(pkg.real)) return
    seen.add(pkg.real)
    found.push(pkg)
    if (depth < 8) for (const child of packageDirs(join(dir, 'node_modules'))) visit(child, depth + 1)
  }
  for (const dir of packageDirs(modules)) visit(dir, 0)
  for (const entry of list(join(modules, '.bun'))) for (const dir of packageDirs(join(modules, '.bun', entry, 'node_modules'))) visit(dir, 0)
  return found
}

/** Node's resolution of `name` from a package's real directory: the nearest node_modules/<name> up to the app. */
function resolveFrom(fromReal: string, name: string, appReal: string): string | undefined {
  for (let dir = fromReal; ; dir = dirname(dir)) {
    if (basename(dir) !== 'node_modules') {
      const candidate = join(dir, 'node_modules', name)
      if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate)
    }
    if (dir === appReal || dir === dirname(dir)) return undefined
  }
}

/**
 * The direct dependencies of the app (by name) through which the package at `targetReal` is installed: walks the
 * dependency graph backwards from it, following Node's resolution on real paths (so both the hoisted layout and Bun's
 * isolated store links work). Each is `name@version`, sorted. Empty when nothing installed depends on it.
 */
export function directPullers(app: string, direct: Set<string>, targetReal: string, packages = installedPackages(app)): string[] {
  const appReal = realpathSync(app)
  const dependents = new Map<string, InstalledPackage[]>()
  for (const pkg of packages) {
    for (const name of pkg.dependencies) {
      const resolved = resolveFrom(pkg.real, name, appReal)
      if (resolved === undefined || resolved === pkg.real) continue
      dependents.set(resolved, [...(dependents.get(resolved) ?? []), pkg])
    }
  }
  const atTop = new Map<string, string>()
  for (const name of direct) {
    const resolved = resolveFrom(appReal, name, appReal)
    if (resolved !== undefined) atTop.set(resolved, name)
  }
  const pullers = new Set<string>()
  const seen = new Set([targetReal])
  const queue = [targetReal]
  while (queue.length > 0) {
    for (const pkg of dependents.get(queue.shift()!) ?? []) {
      if (seen.has(pkg.real)) continue
      seen.add(pkg.real)
      if (atTop.get(pkg.real) === pkg.name) pullers.add(`${pkg.name}@${pkg.version}`)
      else queue.push(pkg.real)
    }
  }
  return [...pullers].sort()
}
