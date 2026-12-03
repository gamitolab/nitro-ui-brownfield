import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { alpha, appFixture, beta, defaultPackageJson, patchFileName } from './fixture'

// `nuib patches` through the CLI entry point (src/cli.ts), as a user runs it. The fixture app and patch set are fakes;
// --no-install keeps Bun out of these tests (the handlers' own tests cover bun install with a fake runner).

const cli = join(import.meta.dir, '../../cli.ts')

function nuib(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, cli, ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
  return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() }
}

describe('nuib patches through the CLI', () => {
  test('nuib --help lists the patches command', () => {
    const result = nuib(import.meta.dir, '--help')
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('  patches   apply, verify or undo the Nitro UI patch set in this app (install|verify|undo|status); Bun only\n')
  })

  test('nuib patches --help prints its usage and exits 0; without a subcommand it exits 2', () => {
    const help = nuib(import.meta.dir, 'patches', '--help')
    expect(help.code).toBe(0)
    expect(help.stdout.startsWith('nuib patches <install|verify|undo|status> [options]\n')).toBe(true)
    expect(help.stdout).toContain('Applies the Nitro UI patch set this nuib ships to the app')
    expect(help.stdout).toContain('the patch files go to\npatches/nuib/')
    const bare = nuib(import.meta.dir, 'patches')
    expect(bare.code).toBe(2)
    expect(bare.stdout.startsWith('nuib patches <install|verify|undo|status> [options]\n')).toBe(true)
  })

  test('an unknown subcommand is a usage error with exit 2', () => {
    const result = nuib(import.meta.dir, 'patches', 'apply')
    expect(result.code).toBe(2)
    expect(result.stderr.trim()).toBe('nuib patches: unknown subcommand "apply". Use install, verify, undo or status (nuib patches --help).')
  })

  test('verify, install, status and undo run end to end and use patches/nuib/', async () => {
    const f = await appFixture()
    const args = ['--app', f.app, '--patch-set', f.patchSet]
    const keyA = `${alpha.name}@${alpha.version}`
    const keyB = `${beta.name}@${beta.version}`

    const before = nuib(f.scratch, 'patches', 'verify', ...args)
    expect(before.code).toBe(3)

    const installed = nuib(f.scratch, 'patches', 'install', '--no-install', ...args)
    expect(installed.code).toBe(0)
    expect(installed.stdout).toContain(`nuib patches: added 2 patchedDependencies entries to package.json: ${keyB}, ${keyA}`)
    expect(f.read(`patches/nuib/${patchFileName(alpha)}`)).toBe(readFileSync(join(f.patchSet, patchFileName(alpha)), 'utf8'))
    const state = JSON.parse(f.read('patches/nuib/state.json'))
    expect(state.schema).toBe('nuib.nitro-ui-patches.state/1')
    expect(state.keys).toEqual({ [keyB]: `patches/nuib/${patchFileName(beta)}`, [keyA]: `patches/nuib/${patchFileName(alpha)}` })

    // Entries written, bun install not run: the packages are still original.
    expect(nuib(f.scratch, 'patches', 'verify', ...args).code).toBe(4)
    expect(nuib(f.scratch, 'patches', 'status', ...args).code).toBe(0)

    const undone = nuib(f.scratch, 'patches', 'undo', '--no-install', ...args)
    expect(undone.code).toBe(0)
    expect(f.read('package.json')).toBe(defaultPackageJson)
    expect(undone.stdout).toContain('nuib patches: bun install was not run (--no-install). Run bun install, then nuib patches undo again to verify and remove patches/nuib/state.json.')
    expect(existsSync(join(f.app, `patches/nuib/${patchFileName(alpha)}`))).toBe(false)
    // The state file stays, as a journal, until an undo that runs bun install verifies the packages.
    expect(JSON.parse(f.read('patches/nuib/state.json')).phase).toBe('undoing')
  })
})
