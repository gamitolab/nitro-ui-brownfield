import { createHash } from 'node:crypto'
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, sep } from 'node:path'
import type { Platform } from './config'

/** Bumped when what goes into the engine hash changes, so old cache entries stop matching. */
export const ENGINE_HASH_SCHEMA = '1'

export function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

/**
 * A facade key with the contract key of a project with contracts folded in (contracts/generator.ts): the generated
 * contract code is compiled next to the facade, so a facade built from other contract sources must never be reused.
 * Without a contract key the facade key is returned as it is, so a project without contracts keeps its keys.
 */
export function withContractKey(facadeKey: string, contractKey: string | undefined): string {
  return contractKey === undefined ? facadeKey : sha256(`${facadeKey}\ncontracts ${contractKey}`)
}

/**
 * What the engine hash covers, per platform:
 * - `roots`: directories whose native sources are compiled into the engine. They are walked through symlinks
 *   (the prepared `.nitro/native` tree is mostly symlinks). A directory that resolves into `node_modules`
 *   belongs to an installed package, which is immutable for a given version: it counts as `name@version`.
 * - `files`: single generated files (prepared manifests, CMake config, autolinking) hashed after replacing every
 *   path in `normalize` with `<root>`, so the hash does not depend on where the repository is checked out.
 * - `settings`: build settings and toolchain versions (slices or ABIs, minimum OS, export list, Xcode, NDK...).
 * - `exclude`: real paths of directories that are not read, however a root reaches them. A project with contracts
 *   names the folders of the installed contract library that hold generated code (`generated`, `nitrogen/generated`):
 *   that code changes with every contract edit and is covered by the contract key in the facade keys. An installed
 *   library counts as `name@version` whatever those folders hold; excluding them makes a linked library (a workspace
 *   package, walked file by file) count the same way, so a contract edit does not change the engine key there either.
 */
export interface EngineSpec {
  platform: Platform
  roots: { label: string; path: string }[]
  files: { label: string; path: string }[]
  settings: Record<string, string>
  normalize: string[]
  exclude?: string[]
}

export interface EngineHash {
  hash: string
  inputs: { label: string; digest: string }[]
}

const COMMON_EXTENSIONS = ['.h', '.hpp', '.hh', '.c', '.cc', '.cpp', '.cxx', '.inc', '.def', '.s', '.S', '.modulemap', '.cmake', '.in', '.sh']
const PLATFORM_EXTENSIONS: Record<Platform, string[]> = {
  ios: ['.swift', '.m', '.mm'],
  android: ['.kt', '.java', '.kts', '.gradle', '.pro', '.properties'],
}
const SKIPPED_DIRECTORIES = new Set(['node_modules', 'build', '.build', '.gradle', '.cxx', '.git', '.nitro', 'DerivedData', 'Tests', 'tests', 'test', '__tests__', 'example', 'examples'])
const PLATFORM_SKIPPED_DIRECTORIES: Record<Platform, string[]> = { ios: ['android'], android: ['ios', 'apple'] }

/** A native source the platform's engine build may compile or read. JS and TS never are. */
export function isNativeSource(path: string, platform: Platform): boolean {
  const name = basename(path)
  if (name === 'CMakeLists.txt' || (platform === 'android' && name === 'AndroidManifest.xml')) return true
  const extension = extname(name)
  return COMMON_EXTENSIONS.includes(extension) || PLATFORM_EXTENSIONS[platform].includes(extension)
}

function isInstalled(realPath: string): boolean {
  return realPath.split(sep).includes('node_modules')
}

async function packageIdentity(realPath: string): Promise<string> {
  let directory = realPath
  while (true) {
    try {
      const json = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')) as { name?: string; version?: string }
      if (json.name !== undefined && json.version !== undefined) return `${json.name}@${json.version}`
    } catch {}
    const parent = dirname(directory)
    if (parent === directory) throw new Error(`No package.json above ${realPath}`)
    directory = parent
  }
}

async function walk(spec: EngineSpec, label: string, path: string, inputs: Map<string, string>, visiting: Set<string>) {
  const real = await realpath(path)
  if (spec.exclude?.some((excluded) => real === excluded || real.startsWith(excluded + sep)) === true) return
  if (isInstalled(real)) {
    inputs.set(`${label}: ${await packageIdentity(real)}`, 'installed')
    return
  }
  // Crossing a symlink into a workspace package: that package's version counts too.
  if ((await lstat(path)).isSymbolicLink()) {
    const identity = await packageIdentity(real).catch(() => undefined)
    if (identity !== undefined) inputs.set(`package ${identity}`, 'version')
  }
  const info = await stat(real)
  if (info.isFile()) {
    if (isNativeSource(path, spec.platform)) inputs.set(label, sha256(normalized(await readFile(real), spec.normalize)))
    return
  }
  if (!info.isDirectory() || visiting.has(real)) return
  visiting.add(real)
  for (const entry of (await readdir(real)).sort()) {
    if (entry.startsWith('.') || SKIPPED_DIRECTORIES.has(entry) || PLATFORM_SKIPPED_DIRECTORIES[spec.platform].includes(entry)) continue
    await walk(spec, `${label}/${entry}`, join(path, entry), inputs, visiting)
  }
  visiting.delete(real)
}

/** A root that is a workspace package also counts by its version, so a version bump always changes the hash. */
async function rootVersion(path: string): Promise<string | undefined> {
  try {
    const json = JSON.parse(await readFile(join(await realpath(path), 'package.json'), 'utf8')) as { name?: string; version?: string }
    return json.version === undefined ? undefined : `${json.name}@${json.version}`
  } catch {
    return undefined
  }
}

/** Replaces checkout paths with `<root>` (generated manifests and CMake files embed absolute paths). */
function normalized(content: Buffer, prefixes: string[]): Buffer | string {
  if (!prefixes.some((prefix) => content.includes(prefix))) return content
  let text = content.toString('utf8')
  for (const prefix of [...prefixes].sort((a, b) => b.length - a.length)) text = text.replaceAll(prefix, '<root>')
  return text
}

export async function engineHash(spec: EngineSpec): Promise<EngineHash> {
  const inputs = new Map<string, string>()
  inputs.set('setting schema', ENGINE_HASH_SCHEMA)
  inputs.set('setting platform', spec.platform)
  for (const [key, value] of Object.entries(spec.settings)) inputs.set(`setting ${key}`, value)
  for (const root of spec.roots) {
    const version = await rootVersion(root.path)
    if (version !== undefined) inputs.set(`${root.label}: ${version}`, 'version')
    await walk(spec, root.label, root.path, inputs, new Set())
  }
  for (const file of spec.files) {
    inputs.set(file.label, sha256(normalized(await readFile(file.path), spec.normalize)))
  }
  const sorted = [...inputs.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([label, digest]) => ({ label, digest }))
  const hash = sha256(sorted.map((input) => `${input.label}\t${input.digest}\n`).join(''))
  return { hash, inputs: sorted }
}

/**
 * The framework fingerprint is SHA-256 of the framework JS, computed by the bundler (`splitStaticFramework`). The
 * framework sets it as its id and the app bytecode checks it at start (`framework?.id !== "<fingerprint>"`).
 *
 * It is taken from the framework's C (`NitroUIFramework.c`, `shermes -emit-c`), where every string of the unit is
 * NUL-terminated in `s_ascii_pool`, so the id is one whole entry of exactly 64 hex characters. It cannot be read from
 * the bytecode alone: Hermes packs its string storage, so the id touches, or even shares characters with, whatever
 * strings the app happens to have (`#eef2ff166117…` in one real app, the `f` shared). The bytecode must then carry
 * that exact string: the value stays the id of the framework that was actually built with this content, and a
 * bytecode built against another framework fails here instead of at start.
 */
export function readFingerprint(bytecode: Uint8Array, frameworkSource: Uint8Array | string): string {
  const ids = frameworkStrings(frameworkSource).filter((value) => /^[0-9a-f]{64}$/.test(value))
  if (ids.length === 0) throw new Error('The bytecode carries no framework fingerprint; was it bundled for Release with the static framework?')
  const text = new TextDecoder('latin1').decode(bytecode)
  const candidates = new Set(ids.filter((value) => text.includes(value)))
  if (candidates.size === 0) {
    throw new Error(`The bytecode does not carry the id of the framework built with it (${ids.join(', ')}); rebuild the app and its bytecode with the same native framework`)
  }
  if (candidates.size > 1) throw new Error(`The bytecode carries ${candidates.size} candidate framework fingerprints`)
  return [...candidates][0]!
}

/** The strings of `s_ascii_pool` in the C that `shermes -emit-c` writes: char literals, each string ended by `'\0'`. */
function frameworkStrings(source: Uint8Array | string): string[] {
  const text = typeof source === 'string' ? source : new TextDecoder('latin1').decode(source)
  const pool = /\bs_ascii_pool\[\]\s*=\s*\{(.*?)\n\};/s.exec(text)
  if (pool === null) throw new Error('NitroUIFramework.c has no s_ascii_pool; the shermes C output changed, so the framework fingerprint cannot be read')
  const characters = [...pool[1]!.matchAll(/'((?:\\[^']+|[^'\\]))'/g)].map(([, literal]) => character(literal!))
  return characters.join('').split('\0').slice(0, -1)
}

function character(literal: string): string {
  if (!literal.startsWith('\\')) return literal
  const escape = literal.slice(1)
  if (/^x[0-9a-fA-F]+$/.test(escape)) return String.fromCharCode(Number.parseInt(escape.slice(1), 16))
  if (/^[0-7]{1,3}$/.test(escape)) return String.fromCharCode(Number.parseInt(escape, 8))
  const simple: Record<string, string> = { n: '\n', r: '\r', t: '\t', "'": "'", '"': '"', '\\': '\\', '?': '?' }
  const value = simple[escape]
  if (value === undefined) throw new Error(`NitroUIFramework.c has an escape this reader does not know in s_ascii_pool: '${literal}'`)
  return value
}
