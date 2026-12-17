import { beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { BUN_LOADERS, BUN_ONLY_ALLOW_LIST, build, check, COMMAND_MODULES, NODE_LOADERS, PACKAGE_ROOT, rewriteSpecifiers } from '../scripts/build'
import { BUN_RUNTIME_COMMANDS, bunRequired, rerunOnBun } from '../src/runtime'

const SRC = join(PACKAGE_ROOT, 'src')
const BIN = join(PACKAGE_ROOT, 'dist', 'cli.js')
const VERSION = (JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')) as { version: string }).version

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'nuib-build-'))
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), contents)
  }
  return root
}

describe('the Bun-only check', () => {
  test('passes on the real sources with an empty allow list; the computed imports left are the declared loaders', () => {
    expect(BUN_ONLY_ALLOW_LIST).toEqual({})
    const result = check(SRC, BUN_ONLY_ALLOW_LIST, COMMAND_MODULES, BUN_RUNTIME_COMMANDS, BUN_LOADERS, NODE_LOADERS)
    expect(result.errors).toEqual([])
    expect(result.allowed).toEqual([])
    expect(new Set(result.loaded.map((finding) => finding.file))).toEqual(new Set([...Object.keys(BUN_LOADERS), ...Object.keys(NODE_LOADERS)]))
    expect(result.bunRuntimeCommands).toEqual([...BUN_RUNTIME_COMMANDS].sort())
  })

  test('a computed import of plain JavaScript (NODE_LOADERS) is declared but gates no command; a stale or doubled entry fails', () => {
    const src = fixture({
      'cli.ts': "import { c } from './commands/check'\n",
      'commands/check.ts': "import { load } from '../load'\nexport const c = load\n",
      'load.ts': "import { join } from 'node:path'\nexport const load = () => import(join('/x', 'entry.js'))\n",
    })
    const ok = check(src, {}, { check: 'commands/check.ts' }, [], {}, { 'load.ts': 'loads plain JavaScript' })
    expect(ok.errors).toEqual([])
    expect(ok.loaded.map((finding) => finding.file)).toEqual(['load.ts'])
    expect(ok.bunRuntimeCommands).toEqual([])
    // The same module as a Bun loader makes check a Bun-runtime command.
    expect(check(src, {}, { check: 'commands/check.ts' }, ['check'], { 'load.ts': 'loads TypeScript' }).errors).toEqual([])
    expect(check(src, {}, { check: 'commands/check.ts' }, [], {}, { 'load.ts': 'x', 'commands/check.ts': 'y' }).errors).toEqual([
      'src/commands/check.ts is in NODE_LOADERS but has no computed import any more (or is not reached): remove it',
    ])
    expect(check(src, {}, { check: 'commands/check.ts' }, ['check'], { 'load.ts': 'x' }, { 'load.ts': 'y' }).errors).toEqual(['src/load.ts is in both BUN_LOADERS and NODE_LOADERS: it is one or the other'])
  })

  test('a computed import fails outside BUN_LOADERS; inside, it gates the commands that reach it; a stale loader fails', () => {
    const src = fixture({
      'cli.ts': "import { p } from './commands/package'\nimport { q } from './q'\n",
      'commands/package.ts': "import { join } from 'node:path'\nexport const p = () => import(join('/x', 'a.ts'))\nexport const ok = () => import('../q')\n",
      'q.ts': 'export const q = 1\n',
    })
    const failed = check(src, {}, { package: 'commands/package.ts' }, [])
    expect(failed.errors).toContain("src/commands/package.ts:2: dynamic import of a computed specifier is reachable from the bin and does not run on Node: export const p = () => import(join('/x', 'a.ts'))")
    const ok = check(src, {}, { package: 'commands/package.ts', other: 'q.ts' }, ['package'], { 'commands/package.ts': 'loads x' })
    expect(ok.errors).toEqual([])
    expect(ok.loaded.map((finding) => finding.line)).toEqual([2])
    const stale = check(src, {}, { package: 'commands/package.ts' }, ['package'], { 'commands/package.ts': 'loads x', 'q.ts': 'loads y' })
    expect(stale.errors).toEqual(['src/q.ts is in BUN_LOADERS but has no computed import any more (or is not reached): remove it'])
  })

  test('fails on a Bun-only API reachable from the bin, and ignores one that is not reachable', () => {
    const src = fixture({
      'cli.ts': "import { a } from './a'\nimport type { T } from './typeonly'\na()\n",
      'a.ts': "import { b } from './dir'\nexport const a = () => b()\n",
      'dir/index.ts': 'export const b = () => Bun.spawn(["ls"])\n',
      'typeonly.ts': 'export type T = string\nconst x = Bun.version\n',
      'unreached.ts': 'export const c = import.meta.dir\n',
    })
    const result = check(src, {}, {}, [])
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toContain('src/dir/index.ts:1: Bun global is reachable from the bin')
  })

  test('catches bun: imports, import.meta.dir and unguarded process.execPath, but not a guarded one', () => {
    const src = fixture({
      'cli.ts': [
        "import { test } from 'bun:test'",
        'const here = import.meta.dir',
        'const bun = process.execPath',
        "const ok = process.versions.bun !== undefined ? process.execPath : 'bun'",
        '// Bun.spawn in a comment is fine',
        'const runtime = process.execPath // either runtime: this process, Bun or Node',
        'const other = Bun.version // either runtime',
      ].join('\n'),
    })
    const lines = check(src, {}, {}, []).errors.map((error) => error.split(':')[1])
    // The "either runtime" mark covers process.execPath only, never a Bun global.
    expect(lines).toEqual(['1', '2', '3', '7'])
  })

  test('an allow-listed file is reported, not failed; a stale entry and a stale command list fail', () => {
    const src = fixture({
      'cli.ts': "import { p } from './commands/package'\nimport { q } from './q'\n",
      'commands/package.ts': 'export const p = Bun.version\n',
      'q.ts': 'export const q = 1\n',
    })
    const ok = check(src, { 'commands/package.ts': 'temporary' }, { package: 'commands/package.ts', other: 'q.ts' }, ['package'])
    expect(ok.errors).toEqual([])
    expect(ok.allowed.map((finding) => finding.file)).toEqual(['commands/package.ts'])
    const stale = check(src, { 'commands/package.ts': 'temporary', 'q.ts': 'temporary' }, { package: 'commands/package.ts' }, [])
    expect(stale.errors).toContain('src/q.ts is on the Bun-only allow list but uses no Bun-only API any more (or is not reached): remove it from the list')
    expect(stale.errors.some((error) => error.startsWith('commands that reach Bun-only code are [package]'))).toBe(true)
  })

  test('relative specifiers are rewritten to the emitted files, directories to their index', () => {
    const src = fixture({ 'cli.ts': '', 'a.ts': '', 'dir/index.ts': '', 'data.json': '{}' })
    const code = 'import { a } from "./a";\nexport * from "./dir";\nconst m = await import("./a");\nimport x from "node:fs";\n'
    expect(rewriteSpecifiers(code, join(src, 'cli.ts'))).toBe(
      'import { a } from "./a.js";\nexport * from "./dir/index.js";\nconst m = await import("./a.js");\nimport x from "node:fs";\n',
    )
  })
})

describe('bunRequired', () => {
  test('prints one line and refuses a Bun-runtime command when not on Bun', () => {
    const lines: string[] = []
    expect(bunRequired('package', false, (line) => lines.push(line))).toBe(true)
    expect(lines).toEqual([
      'nuib package: Bun is required (https://bun.sh): it runs the Nitro UI CLI and bundler, which run only on Bun, and bun is not on PATH.',
    ])
    expect(bunRequired('package', true, () => {})).toBe(false)
    expect(bunRequired('check', false, () => {})).toBe(false)
  })
})

describe('rerunOnBun', () => {
  const argv = ['/usr/bin/node', '/app/node_modules/.bin/nuib', 'package', '--platform', 'ios']

  test('under Node, a Bun-runtime command runs again on Bun with the same arguments and its exit code is returned', () => {
    const calls: { file: string; args: string[] }[] = []
    const status = rerunOnBun('package', argv, false, (file, args) => {
      calls.push({ file, args })
      return { status: 7 }
    })
    expect(status).toBe(7)
    expect(calls).toEqual([{ file: 'bun', args: ['/app/node_modules/.bin/nuib', 'package', '--platform', 'ios'] }])
  })

  test('a run ended by a signal counts as a failure', () => {
    expect(rerunOnBun('package', argv, false, () => ({ status: null }))).toBe(1)
  })

  test('the process goes on when it is Bun already, the command runs on Node, or bun is not on PATH', () => {
    const never = () => {
      throw new Error('must not spawn')
    }
    expect(rerunOnBun('package', argv, true, never)).toBeUndefined()
    expect(rerunOnBun('check', argv, false, never)).toBeUndefined()
    expect(rerunOnBun(undefined, argv, false, never)).toBeUndefined()
    expect(rerunOnBun('package', argv, false, () => ({ status: null, error: new Error('spawn bun ENOENT') }))).toBeUndefined()
  })
})

describe('the built bin under plain Node, without Bun on PATH', () => {
  let path: string
  beforeAll(async () => {
    await build()
    const bin = mkdtempSync(join(tmpdir(), 'nuib-node-path-'))
    const node = spawnSync('sh', ['-c', 'command -v node'], { encoding: 'utf8' }).stdout.trim()
    symlinkSync(node, join(bin, 'node'))
    path = `${bin}:/usr/bin:/bin`
  })

  const node = (args: string[], cwd = PACKAGE_ROOT) => {
    const result = spawnSync('node', [BIN, ...args], { cwd, encoding: 'utf8', env: { PATH: path, HOME: process.env.HOME } })
    return { status: result.status, stdout: result.stdout, stderr: result.stderr }
  }

  test('the environment has no bun', () => {
    expect(spawnSync('sh', ['-c', 'command -v bun'], { env: { PATH: path } }).status).not.toBe(0)
    expect(readFileSync(BIN, 'utf8').split('\n')[0]).toBe('#!/usr/bin/env node')
  })

  test('--version prints the package version', () => {
    expect(node(['--version'])).toEqual({ status: 0, stdout: `${VERSION}\n`, stderr: '' })
  })

  test('--help prints the same help as the sources under Bun', () => {
    const fromSource = spawnSync(process.execPath, [join(SRC, 'cli.ts'), '--help'], { encoding: 'utf8' })
    const built = node(['--help'])
    expect(built.status).toBe(0)
    expect(built.stdout).toBe(fromSource.stdout)
    expect(built.stdout).toContain('nuib <command> [options]')
  })

  test('check --help prints the check usage', () => {
    const result = node(['check', '--help'])
    expect(result.status).toBe(0)
    expect(result.stdout).toStartWith('nuib check [options]')
  })

  test('patches status runs in an empty app', () => {
    const app = mkdtempSync(join(tmpdir(), 'nuib-node-app-'))
    writeFileSync(join(app, 'package.json'), '{"name":"app","private":true}\n')
    const built = node(['patches', 'status'], app)
    const fromSource = spawnSync(process.execPath, [join(SRC, 'cli.ts'), 'patches', 'status'], { cwd: app, encoding: 'utf8' })
    expect(built.status).toBe(0)
    expect(built.stderr).toBe('')
    expect(built.stdout).toBe(fromSource.stdout)
  })

  test('patches install without bun on PATH refuses in one line and changes nothing', () => {
    const app = mkdtempSync(join(tmpdir(), 'nuib-node-app-'))
    const manifest = '{"name":"app","private":true}\n'
    writeFileSync(join(app, 'package.json'), manifest)
    const result = node(['patches', 'install'], app)
    expect(result.status).toBe(1)
    expect(result.stderr).toBe(
      'nuib patches: Bun is required (https://bun.sh): install runs bun install so the Nitro UI packages are reinstalled with the patch set, and bun is not on PATH. Nothing was changed.\n',
    )
    expect(readFileSync(join(app, 'package.json'), 'utf8')).toBe(manifest)
    expect(readdirSync(app)).toEqual(['package.json'])
  })

  test('a command that needs Bun fails with one line saying so', () => {
    const app = mkdtempSync(join(tmpdir(), 'nuib-node-app-'))
    const result = node(['package'], app)
    expect(result.status).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toBe(
      'nuib package: Bun is required (https://bun.sh): it runs the Nitro UI CLI and bundler, which run only on Bun, and bun is not on PATH.\n',
    )
    expect(existsSync(join(app, '.nuib'))).toBe(false)
  })
})

describe('the built bin under Node, with Bun on PATH', () => {
  beforeAll(async () => {
    await build()
  })

  test('a command that needs Bun runs again on Bun instead of refusing', () => {
    const app = mkdtempSync(join(tmpdir(), 'nuib-node-bun-app-'))
    const node = spawnSync('sh', ['-c', 'command -v node'], { encoding: 'utf8' }).stdout.trim()
    const path = `${dirname(process.execPath)}:${dirname(node)}:/usr/bin:/bin`
    const result = spawnSync(node, [BIN, 'package'], { cwd: app, encoding: 'utf8', env: { PATH: path, HOME: process.env.HOME } })
    // The Bun process got as far as reading the project: the refusal is about the project, not about the runtime.
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('No package.json in')
    expect(result.stderr).not.toContain('Bun is required')
  })
})
