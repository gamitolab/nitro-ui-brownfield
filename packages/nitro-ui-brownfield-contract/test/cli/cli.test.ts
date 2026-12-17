import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { run } from '../../src/cli/main'

const PKG = join(import.meta.dir, '..', '..')
const SAMPLES = join(PKG, 'test', 'generator', 'samples')
const scratches: string[] = []
afterAll(() => {
  for (const s of scratches) rmSync(s, { recursive: true, force: true })
})

/** A scratch project with the four sample contracts copied into `contracts/`. */
function project() {
  const dir = mkdtempSync(join(tmpdir(), 'nitro-ui-contract-cli-'))
  scratches.push(dir)
  mkdirSync(join(dir, 'contracts'))
  for (const name of ['shop', 'orders', 'loyalty', 'back-handler']) copyFileSync(join(SAMPLES, `${name}.contract.ts`), join(dir, 'contracts', `${name}.contract.ts`))
  return dir
}

const outputs = ['--js', 'out/js', '--specs', 'out/specs', '--swift', 'out/swift', '--kotlin', 'out/kotlin']

function cli(cwd: string, ...args: string[]) {
  let stdout = ''
  let stderr = ''
  const code = run(args, { cwd, stdout: (s) => (stdout += `${s}\n`), stderr: (s) => (stderr += `${s}\n`) })
  return { code, stdout, stderr }
}

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((p) => statSync(join(dir, p)).isFile()).sort()
}

describe('nitro-ui-contract generate', () => {
  test('writes every output file and the manifest', () => {
    const dir = project()
    const r = cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    expect(r.stderr).toBe('')
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('wrote 28 files')
    expect(filesUnder(join(dir, 'out'))).toContain('specs/nitro-ui-contract.manifest.json')
    expect(filesUnder(join(dir, 'out')).length).toBe(28)
  })

  test('a contract with diagnostics: prints them, exits non-zero and writes nothing', () => {
    const dir = project()
    writeFileSync(join(dir, 'contracts', 'bad.contract.ts'), "import type { Contract } from 'nitro-ui-brownfield-contract'\nexport interface Bad extends Contract { a(): null }\n")
    const r = cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('NULL_TYPE (rule 4): A missing value is `undefined` (`T | undefined` or `name?: T`), never `null`. contract "Bad", member "a": null is not allowed in a contract')
    expect(r.stderr).toContain('bad.contract.ts:2:')
    expect(existsSync(join(dir, 'out'))).toBe(false)
  })

  test('is idempotent: a second run writes nothing and says so', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    const before = filesUnder(join(dir, 'out')).map((p) => statSync(join(dir, 'out', p)).mtimeMs)
    const r = cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('up to date, nothing written')
    expect(filesUnder(join(dir, 'out')).map((p) => statSync(join(dir, 'out', p)).mtimeMs)).toEqual(before)
  })

  test('takes paths in any order and gives the same output', () => {
    const a = project()
    const b = project()
    cli(a, 'generate', 'contracts/shop.contract.ts', 'contracts/orders.contract.ts', 'contracts/loyalty.contract.ts', 'contracts/back-handler.contract.ts', ...outputs)
    cli(b, 'generate', 'contracts/back-handler.contract.ts', 'contracts/loyalty.contract.ts', 'contracts/orders.contract.ts', 'contracts/shop.contract.ts', ...outputs)
    const files = filesUnder(join(a, 'out'))
    expect(filesUnder(join(b, 'out'))).toEqual(files)
    for (const f of files) expect(readFileSync(join(b, 'out', f), 'utf8')).toBe(readFileSync(join(a, 'out', f), 'utf8'))
  })

  test('removes the files of a contract that is gone, and only files the manifest lists', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    writeFileSync(join(dir, 'out', 'swift', 'facade', 'Mine.swift'), '// not generated\n')
    rmSync(join(dir, 'contracts', 'orders.contract.ts'))
    const r = cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('removed 6 files')
    expect(existsSync(join(dir, 'out', 'specs', 'Orders.nitro.ts'))).toBe(false)
    expect(existsSync(join(dir, 'out', 'js', 'orders.contract.generated.ts'))).toBe(false)
    expect(existsSync(join(dir, 'out', 'swift', 'facade', 'Mine.swift'))).toBe(true)
  })
})

test('never removes a file outside the output folders, even when the manifest lists it', () => {
  const dir = project()
  cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
  const manifestFile = join(dir, 'out', 'specs', 'nitro-ui-contract.manifest.json')
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
  manifest.files.push({ path: '../../contracts/shop.contract.ts', sha256: '0' })
  writeFileSync(manifestFile, JSON.stringify(manifest))
  const r = cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
  expect(r.code).toBe(0)
  expect(existsSync(join(dir, 'contracts', 'shop.contract.ts'))).toBe(true)
})

describe('nitro-ui-contract generate --check', () => {
  test('fresh output: exits 0 and writes nothing', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    const r = cli(dir, 'generate', '--check', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('up to date')
  })

  test('no output yet: exits non-zero, names the missing files, writes nothing', () => {
    const dir = project()
    const r = cli(dir, 'generate', '--check', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('missing: out/specs/Shop.nitro.ts')
    expect(existsSync(join(dir, 'out'))).toBe(false)
  })

  test('a file edited by hand: exits non-zero and names it', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    writeFileSync(join(dir, 'out', 'swift', 'facade', 'Shop.swift'), '// edited\n')
    const r = cli(dir, 'generate', '--check', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('stale: out/swift/facade/Shop.swift')
    expect(readFileSync(join(dir, 'out', 'swift', 'facade', 'Shop.swift'), 'utf8')).toBe('// edited\n')
  })

  test('a contract changed since the last run: exits non-zero', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    const path = join(dir, 'contracts', 'orders.contract.ts')
    writeFileSync(path, readFileSync(path, 'utf8').replace('showOrder(id: string): boolean', 'showOrder(id: string, force: boolean): boolean'))
    const r = cli(dir, 'generate', '--check', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('stale: out/specs/Orders.nitro.ts')
  })

  test('a contract removed since the last run: its files are reported as left over', () => {
    const dir = project()
    cli(dir, 'generate', 'contracts/*.contract.ts', ...outputs)
    rmSync(join(dir, 'contracts', 'orders.contract.ts'))
    const r = cli(dir, 'generate', '--check', 'contracts/*.contract.ts', ...outputs)
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('left over: out/specs/Orders.nitro.ts')
  })
})

describe('nitro-ui-contract usage', () => {
  test('--help prints the usage with every option', () => {
    const r = cli(PKG, '--help')
    expect(r.code).toBe(0)
    for (const option of ['generate', '--js', '--specs', '--swift', '--kotlin', '--manifest', '--check']) expect(r.stdout).toContain(option)
  })

  test('a missing output folder is a usage error', () => {
    const dir = project()
    const r = cli(dir, 'generate', 'contracts/*.contract.ts', '--js', 'out/js')
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('--specs')
  })

  test('an unknown option is a usage error', () => {
    const r = cli(PKG, 'generate', 'x.contract.ts', ...outputs, '--fast')
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('--fast')
  })

  test('a pattern that matches no file is an error', () => {
    const dir = project()
    const r = cli(dir, 'generate', 'nowhere/*.contract.ts', ...outputs)
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('nowhere/*.contract.ts')
  })

  test('the package bin runs the command', () => {
    const manifest = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8'))
    expect(manifest.bin).toEqual({ 'nitro-ui-contract': 'dist/cli/bin.js' })
    // The built bin, run by Node as an installed package runs it (`bun scripts/build.ts` writes it).
    const bin = join(PKG, manifest.bin['nitro-ui-contract'])
    expect(readFileSync(bin, 'utf8')).toStartWith('#!/usr/bin/env node\n')
    const result = spawnSync('node', [bin, '--help'], { encoding: 'utf8' })
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('nitro-ui-contract generate')
  })
})
