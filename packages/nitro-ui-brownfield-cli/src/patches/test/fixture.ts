// Test fixtures for the Nitro UI patch module: two fake packages (one scoped), patch files made with `git diff`
// against their pristine trees, a manifest built from them, an app with those packages installed (hoisted or
// isolated layout), and an install runner that behaves like `bun install` with `patchedDependencies`: a copy whose
// `name@version` key is present gets the patched tree, any other copy gets the pristine tree. No network.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { buildManifest, writeManifest } from '../manifest'
import { parseJsonText } from '../json-text'
import type { InstallRunner, PatchContext } from '../commands'

export interface FakePackage {
  name: string
  version: string
  pristine: Record<string, string>
  patched: Record<string, string>
}

export const alpha: FakePackage = {
  name: 'fixture-alpha',
  version: '1.0.0',
  pristine: {
    'index.js': 'export const a = 1\n',
    'Package.swift': '// swift-tools-version: 5.9 (1)\n',
    'Sources/A.swift': 'let a = 1\n',
    'gone.txt': 'deleted by the patch\n',
  },
  patched: {
    'index.js': 'export const a = 2\n',
    'Package.swift': '// swift-tools-version: 5.9 (2)\n',
    'Sources/A.swift': 'let a = 1\n',
    'Sources/New.swift': 'let added = true\n',
  },
}

export const beta: FakePackage = {
  name: '@fixture/beta',
  version: '2.3.4',
  pristine: { 'src/index.ts': 'export const b = "before"\n', 'README.md': 'beta\n' },
  patched: { 'src/index.ts': 'export const b = "after"\n', 'README.md': 'beta\n' },
}

export const packages = [alpha, beta]

/** Writes a package tree (package.json plus files) into dir. */
export function writeTree(dir: string, pkg: FakePackage, files: Record<string, string>, version = pkg.version) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: pkg.name, version }, null, 2) + '\n')
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
}

export function git(cwd: string, ...args: string[]): string {
  const result = Bun.spawnSync(['git', '-c', 'core.autocrlf=false', '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(cwd) },
  })
  if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr.toString()}`)
  return result.stdout.toString()
}

/** The patch between two package trees, made with `git diff` the way the patch authors make it. */
export function makePatch(pristineDir: string, patchedDir: string, scratch: string): string {
  const work = mkdtempSync(join(scratch, 'diff-'))
  cpSync(pristineDir, work, { recursive: true })
  git(work, 'init', '-q')
  git(work, 'add', '-A')
  git(work, 'commit', '-qm', 'pristine')
  for (const entry of new Bun.Glob('**/*').scanSync({ cwd: work, dot: true, onlyFiles: true })) {
    if (!entry.startsWith('.git/')) rmSync(join(work, entry))
  }
  cpSync(patchedDir, work, { recursive: true })
  git(work, 'add', '-A')
  const patch = git(work, 'diff', '--cached', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/')
  rmSync(work, { recursive: true, force: true })
  return patch
}

export const patchFileName = (pkg: { name: string; version: string }) => `${pkg.name.replace('/', '+')}@${pkg.version}.patch`

export interface PatchSetFixture {
  scratch: string
  pristine: string
  patched: string
  patchSet: string
}

/** Pristine and patched trees, patch files and a manifest under a new scratch directory. */
export async function patchSetFixture(list: FakePackage[] = packages): Promise<PatchSetFixture> {
  const scratch = mkdtempSync(join(tmpdir(), 'nuib-patches-'))
  const pristine = join(scratch, 'pristine')
  const patched = join(scratch, 'patched')
  const patchSet = join(scratch, 'set')
  mkdirSync(patchSet, { recursive: true })
  for (const pkg of list) {
    writeTree(join(pristine, pkg.name), pkg, pkg.pristine)
    writeTree(join(patched, pkg.name), pkg, pkg.patched)
    writeFileSync(join(patchSet, patchFileName(pkg)), makePatch(join(pristine, pkg.name), join(patched, pkg.name), scratch))
  }
  const manifest = await buildManifest({ patches: patchSet, pristine, patched, label: 'Fixture UI 1.0' })
  await writeManifest(join(patchSet, 'manifest.json'), manifest)
  return { scratch, pristine, patched, patchSet }
}

export const defaultPackageJson =
  '{\n  "name": "shop",\n  "private": true,\n  "scripts": {\n    "postinstall": "nitro-ui prepare"\n  },\n  "dependencies": {\n    "fixture-alpha": "1.0.0"\n  },\n  "devDependencies": {\n    "@fixture/beta": "2.3.4"\n  }\n}\n'

export interface AppFixture extends PatchSetFixture {
  app: string
  /** Directories of every installed copy of the fixture packages, with the version each one carries. */
  copies: { pkg: FakePackage; dir: string; version: string }[]
  runner: InstallRunner & { calls: number; fail?: string; noop?: boolean }
  out: string[]
  context(extra?: Partial<PatchContext>): PatchContext
  read(path: string): string
}

export interface AppOptions {
  packageJson?: string
  layout?: 'hoisted' | 'isolated'
  versions?: Record<string, string>
  lockfile?: string | null
}

export async function appFixture(options: AppOptions = {}): Promise<AppFixture> {
  const set = await patchSetFixture()
  const app = join(set.scratch, 'app')
  mkdirSync(app, { recursive: true })
  writeFileSync(join(app, 'package.json'), options.packageJson ?? defaultPackageJson)
  if (options.lockfile !== null) writeFileSync(join(app, options.lockfile ?? 'bun.lock'), '{}\n')
  const copies: AppFixture['copies'] = []
  for (const pkg of packages) {
    const version = options.versions?.[pkg.name] ?? pkg.version
    let dir: string
    if (options.layout === 'isolated') {
      dir = join(app, 'node_modules/.bun', `${pkg.name.replace('/', '+')}@${version}+0123abcd`, 'node_modules', pkg.name)
      writeTree(dir, pkg, pkg.pristine, version)
      // In the isolated layout only direct dependencies are linked at the top; beta stays transitive.
      if (pkg === alpha) {
        mkdirSync(join(app, 'node_modules'), { recursive: true })
        symlinkSync(dir, join(app, 'node_modules', pkg.name))
      }
    } else {
      dir = join(app, 'node_modules', pkg.name)
      writeTree(dir, pkg, pkg.pristine, version)
    }
    copies.push({ pkg, dir, version })
  }
  const out: string[] = []
  const runner = (async (command: string[], cwd: string) => {
    runner.calls++
    if (runner.fail !== undefined) return { status: 1, output: runner.fail }
    if (runner.noop) return { status: 0, output: 'fake bun install: no changes' }
    const text = readFileSync(join(cwd, 'package.json'), 'utf8')
    const patchedDependencies = (parseJsonText(text).value as Record<string, any>).patchedDependencies ?? {}
    for (const copy of copies) {
      const value = patchedDependencies[`${copy.pkg.name}@${copy.version}`]
      const apply = typeof value === 'string' && existsSync(join(cwd, value))
      writeTree(copy.dir, copy.pkg, apply ? copy.pkg.patched : copy.pkg.pristine, copy.version)
      if (apply) writeFileSync(join(copy.dir, '.bun-tag-0123abcd'), '')
    }
    return { status: 0, output: `fake ${command.join(' ')}` }
  }) as AppFixture['runner']
  runner.calls = 0
  return {
    ...set,
    app,
    copies,
    runner,
    out,
    context: (extra = {}) => ({ app, patchSet: set.patchSet, runner, print: (line: string) => out.push(line), ...extra }),
    read: (path: string) => readFileSync(join(app, path), 'utf8'),
  }
}

/** Every file under dir (relative path → content), for "nothing was written" assertions. */
export function snapshot(dir: string): Record<string, string> {
  const files: Record<string, string> = {}
  for (const entry of new Bun.Glob('**/*').scanSync({ cwd: dir, dot: true, onlyFiles: true, followSymlinks: false })) {
    files[entry] = readFileSync(join(dir, entry), 'latin1')
  }
  return files
}

export const text = (out: string[]) => out.join('\n')
