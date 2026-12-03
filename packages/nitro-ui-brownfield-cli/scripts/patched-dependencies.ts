#!/usr/bin/env bun
// This repository applies the Nitro UI patch set to itself: its root package.json declares Bun's patchedDependencies
// pointing at the patch files this CLI ships (src/patches/set/), so a plain `bun install` in a clone gives patched
// packages. This script derives that block from the set's manifest, so the two cannot drift, and checks node_modules.
//
//   bun scripts/patched-dependencies.ts print  [--cli-dir <path>]
//   bun scripts/patched-dependencies.ts write  --package-json <file> [--cli-dir <path>]
//   bun scripts/patched-dependencies.ts check  --package-json <file> [--cli-dir <path>]
//   bun scripts/patched-dependencies.ts verify [--root <dir>]
//
// --cli-dir is the path of this CLI package relative to the directory of the root package.json (default: computed
// from the two locations on disk). `verify` exits 1 unless every installed copy of every patched package is at the
// supported version and has the patched content (Bun installs an unpatched package, with exit 0, when the version
// does not match the patchedDependencies key).
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { loadManifest, type Manifest } from '../src/patches/manifest'
import { copyState, installedCopies } from '../src/patches/tree'

const CLI_DIR = resolve(import.meta.dir, '..')
const PATCH_SET = join(CLI_DIR, 'src', 'patches', 'set')

/** The patchedDependencies block: `name@version` to the shipped patch file, relative to the root package.json. */
export function patchedDependenciesBlock(manifest: Manifest, cliDir: string): Record<string, string> {
  const base = cliDir.split('\\').join('/').replace(/\/+$/, '')
  return Object.fromEntries(manifest.patches.map((p) => [`${p.name}@${p.version}`, `${base}/src/patches/set/${p.file}`]))
}

/** package.json text with its patchedDependencies replaced by `block` (2-space JSON, trailing newline). */
export function withBlock(packageJsonText: string, block: Record<string, string>): string {
  const pkg = JSON.parse(packageJsonText) as Record<string, unknown>
  pkg.patchedDependencies = block
  return JSON.stringify(pkg, null, 2) + '\n'
}

/** One line per installed copy, and whether all of them are patched at the supported version. */
export function verifyNodeModules(root: string, manifest: Manifest): { ok: boolean; lines: string[] } {
  const lines: string[] = []
  let ok = true
  for (const entry of manifest.patches) {
    const copies = installedCopies(root, entry.name)
    if (copies.length === 0) {
      ok = false
      lines.push(`  ${entry.name}: not installed, supported ${entry.version}`)
    }
    for (const copy of copies) {
      const where = relative(root, copy.dir)
      if (copy.version !== entry.version) {
        ok = false
        lines.push(`  ${entry.name}@${copy.version} (${where}): not the supported version ${entry.version}, so Bun did not patch it`)
        continue
      }
      const state = copyState(copy.dir, entry)
      if (state.kind !== 'patched') ok = false
      lines.push(`  ${entry.name}@${copy.version} (${where}): ${state.kind === 'patched' ? 'patched' : state.kind === 'original' ? 'NOT patched' : `PARTIAL: ${state.differ.join(', ')}`}`)
    }
  }
  return { ok, lines }
}

export async function main(args: string[], print: (line: string) => void = console.log): Promise<number> {
  const [command, ...rest] = args
  const options: Record<string, string> = {}
  for (let i = 0; i < rest.length; i += 2) {
    if (!['--package-json', '--cli-dir', '--root'].includes(rest[i]!) || rest[i + 1] === undefined) {
      print(`patched-dependencies: bad option "${rest[i]}"`)
      return 2
    }
    options[rest[i]!.slice(2)] = rest[i + 1]!
  }
  const manifest = await loadManifest(PATCH_SET)
  if (command === 'verify') {
    const root = resolve(options.root ?? '.')
    const { ok, lines } = verifyNodeModules(root, manifest)
    for (const line of lines) print(line)
    print(ok ? `patched-dependencies: every ${manifest.label} package in ${root} is patched.` : `patched-dependencies: the ${manifest.label} packages in ${root} are not all patched. Run bun install at the repository root; check that the versions are exactly the ones above.`)
    return ok ? 0 : 1
  }
  const packageJson = options['package-json'] === undefined ? undefined : resolve(options['package-json'])
  const cliDir = options['cli-dir'] ?? (packageJson === undefined ? relative(process.cwd(), CLI_DIR) : relative(dirname(packageJson), CLI_DIR))
  const block = patchedDependenciesBlock(manifest, cliDir)
  if (command === 'print') {
    print(JSON.stringify({ patchedDependencies: block }, null, 2))
    return 0
  }
  if ((command === 'write' || command === 'check') && packageJson !== undefined) {
    const text = readFileSync(packageJson, 'utf8')
    const wanted = withBlock(text, block)
    if (command === 'write') {
      if (wanted !== text) writeFileSync(packageJson, wanted)
      print(`patched-dependencies: ${packageJson} ${wanted === text ? 'already declares' : 'now declares'} the ${manifest.label} patches.`)
      return 0
    }
    if (wanted === text) return 0
    print(`patched-dependencies: ${packageJson} does not declare exactly the ${manifest.label} patches of ${PATCH_SET}. Run: bun ${relative(process.cwd(), import.meta.path)} write --package-json ${options['package-json']}${options['cli-dir'] === undefined ? '' : ` --cli-dir ${options['cli-dir']}`}`)
    return 1
  }
  print('usage: bun scripts/patched-dependencies.ts <print|write|check|verify> [--package-json <file>] [--cli-dir <path>] [--root <dir>]')
  return 2
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2))
