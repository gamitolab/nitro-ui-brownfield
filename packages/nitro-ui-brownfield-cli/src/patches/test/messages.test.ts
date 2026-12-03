import { describe, expect, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { EXIT, install, patchesCommand, undo } from '../commands'
import { alpha, appFixture, beta, patchFileName, snapshot, text } from './fixture'

// Every expected failure prints a message a user can act on, never a stack trace; --dry-run for install and
// undo prints what would change and writes nothing.

const keyA = `${alpha.name}@${alpha.version}`
const keyB = `${beta.name}@${beta.version}`

describe('messages and --dry-run', () => {
  test('install --dry-run prints the plan and writes nothing', async () => {
    const f = await appFixture()
    const before = snapshot(f.app)
    expect(await install(f.context({ dryRun: true }))).toBe(EXIT.ok)
    expect(snapshot(f.app)).toEqual(before)
    expect(f.runner.calls).toBe(0)
    expect(text(f.out)).toBe(
      [
        'nuib patches install --dry-run: would change:',
        `  package.json: add patchedDependencies entries ${keyB}, ${keyA}`,
        `  create patches/nuib/${patchFileName(beta)}`,
        `  create patches/nuib/${patchFileName(alpha)}`,
        '  create patches/nuib/state.json',
        '  run bun install, then verify the patched files',
        'Nothing was changed.',
      ].join('\n'),
    )
  })

  test('undo --dry-run prints the plan and writes nothing', async () => {
    const f = await appFixture()
    await install(f.context())
    const before = snapshot(f.app)
    f.out.length = 0
    expect(await undo(f.context({ dryRun: true }))).toBe(EXIT.ok)
    expect(snapshot(f.app)).toEqual(before)
    expect(text(f.out)).toBe(
      [
        'nuib patches undo --dry-run: would change:',
        `  package.json: remove patchedDependencies entries ${keyB}, ${keyA} (and the then empty patchedDependencies block)`,
        `  delete patches/nuib/${patchFileName(beta)}`,
        `  delete patches/nuib/${patchFileName(alpha)}`,
        '  delete patches/nuib/state.json',
        '  run bun install, then verify the packages are original',
        'Nothing was changed.',
      ].join('\n'),
    )
  })

  test('the command layer: usage errors and a missing patch set are one line, no stack trace', async () => {
    const out: string[] = []
    const print = (line: string) => out.push(line)
    expect(await patchesCommand(['frobnicate'], '/nowhere', { print })).toBe(EXIT.usage)
    expect(out[0]).toBe('nuib patches: unknown subcommand "frobnicate". Use install, verify, undo or status (nuib patches --help).')
    const f = await appFixture()
    rmSync(join(f.patchSet, 'manifest.json'))
    out.length = 0
    expect(await patchesCommand(['verify', '--app', f.app, '--patch-set', f.patchSet], '/nowhere', { print })).toBe(EXIT.error)
    expect(out.join('\n')).toBe(`nuib patches: this nuib build ships no Nitro UI patch set (${join(f.patchSet, 'manifest.json')} is missing).`)
    expect(out.join('\n')).not.toContain('    at ')
  })

  test('the command layer parses --dry-run, --no-install and --app', async () => {
    const f = await appFixture()
    const out: string[] = []
    const code = await patchesCommand(['install', '--dry-run', '--no-install', '--app', f.app, '--patch-set', f.patchSet], '/nowhere', { print: (l) => out.push(l), runner: f.runner })
    expect(code).toBe(EXIT.ok)
    expect(out.join('\n')).toContain('  package.json: add patchedDependencies entries')
    expect(out.join('\n')).not.toContain('run bun install, then verify')
    expect(out.join('\n')).toContain('  (bun install not run: --no-install)')
  })
})
