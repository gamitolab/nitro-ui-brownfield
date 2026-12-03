#!/usr/bin/env bun
// Maintainer tool: rebuilds the shipped patch set (src/patches/set/) from the delivered patches (a directory with
// cumulative/ and README.md, kept outside the published repository). Not part of the commands that run in a user's app.
//   bun src/patches/regenerate-set.ts --source <dir> [--out <dir>] [--scratch <dir>] [--tarballs <dir>] [--label <text>]
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { buildManifest, tarballFileName, writeManifest, type TarballHashes } from './manifest'
import { buildTrees, type PatchTarget } from './tarballs'

export const DEFAULT_OUT = join(import.meta.dir, 'set')

export const usage = `bun src/patches/regenerate-set.ts --source <dir> [--out <dir>] [--scratch <dir>] [--tarballs <dir>] [--label <text>]

Rebuilds the shipped Nitro UI patch set from the delivered patches:
  1. reads <source>/cumulative/<name>@<version>.patch and the tarball checksums the delivery records
     (<source>/tarballs-*.tsv and the table in <source>/README.md; where both name a tarball they must agree);
  2. downloads each npm tarball (or copies it from --tarballs), and stops if its sha256, sha1 or integrity is not
     the recorded one;
  3. unpacks it and applies the delivered patch with git apply (the reference tree);
  4. removes from each patch the sections that add a test file inside the package (under a test, tests or
     __tests__ directory, or named *.test.* or *.spec.*), removes those files from the reference tree, and builds the
     manifest from the result, which checks that the distributed patch applies with git apply and gives exactly that
     tree; the manifest records the versions, the tarball checksums and the sha256 of each patch, no commit id;
  5. only then replaces the .patch files and manifest.json in <out>.

  --source    the delivery: a directory with cumulative/<name>@<version>.patch and the checksums (required)
  --out       the shipped set (default: src/patches/set next to this script)
  --scratch   where to download and unpack (default: a new mktemp -d directory, kept and printed); must be
              outside the repository
  --tarballs  a directory of <name>-<version>.tgz to use instead of the registry
  --label     how messages name the set (default: "Nitro UI <version>", the version all patches share)`

const TARBALL_HASHES = /^([0-9a-f]{64})$|^([0-9a-f]{40})$|^(sha512-[A-Za-z0-9+/]+=*)$/

/** The rows of the delivery README's tarball table: `| \`name@version\` | \`sha256\` | \`sha1\` | \`integrity\` |`. */
export function parseTarballTable(readme: string): Record<string, TarballHashes> {
  const table: Record<string, TarballHashes> = {}
  const row = /^\|\s*`([^`]+@[^`@]+)`\s*\|\s*`([0-9a-f]{64})`\s*\|\s*`([0-9a-f]{40})`\s*\|\s*`(sha512-[A-Za-z0-9+/]+=*)`\s*\|\s*$/
  for (const line of readme.split('\n')) {
    const match = row.exec(line.replace(/\r$/, ''))
    if (match !== null) table[match[1]!] = { sha256: match[2]!, sha1: match[3]!, integrity: match[4]! }
  }
  return table
}

/** The rows of a delivery's tarballs-<version>.tsv: `<tarball file>\t<bytes>\t<sha256>\t<sha1>\t<integrity>`, keyed by file name. */
export function parseTarballTsv(tsv: string): Record<string, TarballHashes> {
  const table: Record<string, TarballHashes> = {}
  for (const line of tsv.split('\n')) {
    const [file, , sha, sha1, integrity] = line.replace(/\r$/, '').split('\t')
    if (file === undefined || !file.endsWith('.tgz') || !TARBALL_HASHES.test(sha ?? '') || !TARBALL_HASHES.test(sha1 ?? '') || !TARBALL_HASHES.test(integrity ?? '')) continue
    table[file] = { sha256: sha!, sha1: sha1!, integrity: integrity! }
  }
  return table
}

/** A path inside a package that is a test: under a test, tests or __tests__ directory, or named *.test.* or *.spec.*. */
export function isTestFile(path: string): boolean {
  const parts = path.split('/')
  return parts.slice(0, -1).some((d) => d === 'test' || d === 'tests' || d === '__tests__') || /\.(test|spec)\.[^/]+$/.test(parts.at(-1)!)
}

/**
 * The patch as it is distributed: the delivered patch without the sections that ADD a test file inside
 * the package. A section that changes a test file the package already ships stays, so that file keeps matching the
 * patched sources. Every kept section is byte-identical to the delivered one.
 */
export function distributedPatch(patch: string): { text: string; removed: string[] } {
  const parts = patch.split(/^(?=diff --git )/m)
  const removed: string[] = []
  const kept = parts.filter((part) => {
    if (!part.startsWith('diff --git ')) return true
    const lines = part.split('\n')
    const match = /^diff --git a\/(.+) b\/(.+)$/.exec(lines[0]!.replace(/\r$/, ''))
    const body = lines.findIndex((l) => l.startsWith('@@ ') || l.startsWith('--- '))
    const header = lines.slice(1, body === -1 ? lines.length : body)
    if (match === null || !header.some((l) => l.startsWith('new file mode ')) || !isTestFile(match[2]!)) return true
    removed.push(match[2]!)
    return false
  })
  return { text: kept.join(''), removed: removed.sort() }
}

function git(cwd: string, ...args: string[]): string {
  const result = Bun.spawnSync(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C' } })
  if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')} in ${cwd} failed: ${result.stderr.toString().trim()}`)
  return result.stdout.toString()
}

export interface RegenerateOptions {
  source: string
  out: string
  /** An empty directory outside the repository. */
  scratch: string
  tarballs?: string
  label?: string
  log?: (line: string) => void
}

/** The checksums the delivery records for one tarball: README table and TSV rows must agree where both exist. */
function recordedHashes(source: string, name: string, version: string): Partial<TarballHashes> {
  const readmePath = join(source, 'README.md')
  const fromReadme = existsSync(readmePath) ? parseTarballTable(readFileSync(readmePath, 'utf8'))[`${name}@${version}`] : undefined
  const found: [string, TarballHashes][] = fromReadme === undefined ? [] : [[readmePath, fromReadme]]
  for (const tsv of readdirSync(source).filter((f) => /^tarballs-.+\.tsv$/.test(f)).sort()) {
    const row = parseTarballTsv(readFileSync(join(source, tsv), 'utf8'))[tarballFileName(name, version)]
    if (row !== undefined) found.push([join(source, tsv), row])
  }
  if (found.length === 0) throw new Error(`${source} records no tarball checksums for ${name}@${version} (README.md table or tarballs-*.tsv)`)
  for (const [path, hashes] of found.slice(1)) {
    if (JSON.stringify(hashes) !== JSON.stringify(found[0]![1])) throw new Error(`${name}@${version}: ${found[0]![0]} and ${path} record different checksums`)
  }
  return found[0]![1]
}

export async function regenerateSet(options: RegenerateOptions): Promise<void> {
  const log = options.log ?? (() => {})
  const cumulative = join(options.source, 'cumulative')
  const files = readdirSync(cumulative).filter((f) => f.endsWith('.patch')).sort()
  if (files.length === 0) throw new Error(`no .patch files in ${cumulative}`)

  const targets: PatchTarget[] = files.map((file) => {
    const match = /^(.+)@([^@]+)\.patch$/.exec(file)
    if (match === null) throw new Error(`${file}: name it <package>@<version>.patch`)
    const name = match[1]!.replace('+', '/')
    return { name, version: match[2]!, patch: join(cumulative, file), expected: recordedHashes(options.source, name, match[2]!) }
  })
  const versions = [...new Set(targets.map((t) => t.version))]
  const label = options.label ?? (versions.length === 1 ? `Nitro UI ${versions[0]}` : undefined)
  if (label === undefined) throw new Error(`the patches are for several versions (${versions.join(', ')}); give --label`)

  log(`source: ${options.source}`)
  log(`scratch: ${options.scratch}`)
  // The reference trees: pristine tarball plus the delivered patch.
  const trees = await buildTrees(targets, options.scratch, options.tarballs, log)

  // Build the set in scratch first: nothing in --out changes unless everything above and below passed.
  const staged = join(options.scratch, 'set')
  mkdirSync(staged, { recursive: true })
  for (const [index, file] of files.entries()) {
    const { text, removed } = distributedPatch(readFileSync(join(cumulative, file), 'utf8'))
    writeFileSync(join(staged, file), text)
    if (removed.length === 0) continue
    const target = targets[index]!
    log(`${target.name}@${target.version}: removed from the distributed patch (test files the patch adds): ${removed.join(', ')}`)
    for (const path of removed) rmSync(join(trees.patched, target.name, path))
  }
  // buildManifest applies each distributed patch to the pristine tree with git apply and requires exactly the
  // reference tree minus the removed files.
  await writeManifest(join(staged, 'manifest.json'), await buildManifest({ patches: staged, pristine: trees.pristine, patched: trees.patched, label, tarballs: trees.tarballs }))

  mkdirSync(options.out, { recursive: true })
  for (const old of readdirSync(options.out)) if (old.endsWith('.patch') || old === 'manifest.json') rmSync(join(options.out, old))
  for (const file of [...files, 'manifest.json']) copyFileSync(join(staged, file), join(options.out, file))
  log(`wrote ${options.out}: ${files.length} patches and manifest.json ("${label}")`)
}

export async function regenerateSetCommand(args: string[], print: (line: string) => void = console.log): Promise<number> {
  const options: Record<string, string> = {}
  for (let index = 0; index < args.length; index++) {
    const argument = args[index]!
    if (argument === '-h' || argument === '--help') {
      print(usage)
      return 0
    }
    if (!['--source', '--out', '--scratch', '--tarballs', '--label'].includes(argument) || args[index + 1] === undefined) {
      print(`regenerate-set: bad option "${argument}"\n\n${usage}`)
      return 2
    }
    options[argument.slice(2)] = args[++index]!
  }
  try {
    const repo = git(import.meta.dir, 'rev-parse', '--show-toplevel').trim()
    if (options.source === undefined) {
      print(`regenerate-set: --source <dir> is required: the directory of the delivered patches (cumulative/ and the tarball checksums)\n\n${usage}`)
      return 2
    }
    const source = resolve(options.source)
    if (!existsSync(join(source, 'cumulative'))) throw new Error(`${source}/cumulative is missing: --source must name the directory of the delivered patches`)
    const scratch = resolve(options.scratch ?? mkdtempSync(join(tmpdir(), 'nuib-patch-set-')))
    if (!relative(repo, scratch).startsWith('..')) throw new Error(`--scratch ${scratch} is inside the repository ${repo}; use a directory outside it`)
    mkdirSync(scratch, { recursive: true })
    await regenerateSet({ source, out: resolve(options.out ?? DEFAULT_OUT), scratch, tarballs: options.tarballs && resolve(options.tarballs), label: options.label, log: print })
    print(`scratch kept: ${scratch}`)
    return 0
  } catch (error) {
    print(`regenerate-set: ${(error as Error).message}`)
    return 1
  }
}

if (import.meta.main) process.exitCode = await regenerateSetCommand(process.argv.slice(2))
