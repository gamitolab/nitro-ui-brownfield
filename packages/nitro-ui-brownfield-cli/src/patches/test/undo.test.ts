import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { EXIT, install, undo } from '../commands'
import { alpha, appFixture, beta, defaultPackageJson, patchFileName, snapshot, text } from './fixture'

// Undo removes only what install added (keys, files, state), keeps the user's own patches and every other
// byte of package.json, reinstalls, verifies pristine trees; a second undo is a no-op with exit 0; it works from a
// partial state.

const keyA = `${alpha.name}@${alpha.version}`
const valueA = `patches/nuib/${patchFileName(alpha)}`

function expectPristine(f: Awaited<ReturnType<typeof appFixture>>) {
  for (const copy of f.copies) {
    for (const [path, content] of Object.entries(copy.pkg.pristine)) expect(readFileSync(join(copy.dir, path), 'utf8')).toBe(content)
    for (const path of Object.keys(copy.pkg.patched)) if (!(path in copy.pkg.pristine)) expect(existsSync(join(copy.dir, path))).toBe(false)
  }
}

describe('undo', () => {
  test('restores package.json byte for byte, removes files and state, reinstalls and verifies pristine trees', async () => {
    const f = await appFixture()
    const before = snapshot(f.app)
    expect(await install(f.context())).toBe(EXIT.ok)
    f.out.length = 0
    expect(await undo(f.context())).toBe(EXIT.ok)
    expect(f.read('package.json')).toBe(defaultPackageJson)
    expect(existsSync(join(f.app, 'patches'))).toBe(false)
    expect(f.runner.calls).toBe(2)
    expectPristine(f)
    const after = snapshot(f.app)
    for (const path of Object.keys(after)) if (path.includes('.bun-tag-')) delete after[path]
    expect(after).toEqual(before)
    expect(text(f.out)).toContain(`nuib patches: removed 2 patchedDependencies entries from package.json: @fixture/beta@2.3.4, ${keyA}`)
    expect(text(f.out)).toContain('nuib patches: package.json is byte-identical to before nuib patches install.')
    expect(text(f.out)).toContain('nuib patches: the Fixture UI 1.0 patches are removed and the packages verified as original.')
    expect(text(f.out)).toContain('Next: run nitro-ui prepare --clean')
  })

  test("keeps the user's own patch entry and file, and the user's edits made after install", async () => {
    const pkg = '{\n  "name": "shop",\n  "patchedDependencies": {\n    "react@19.3.0": "patches/react@19.3.0.patch"\n  }\n}\n'
    const f = await appFixture({ packageJson: pkg })
    mkdirSync(join(f.app, 'patches'))
    writeFileSync(join(f.app, 'patches/react@19.3.0.patch'), 'mine\n')
    expect(await install(f.context())).toBe(EXIT.ok)
    writeFileSync(join(f.app, 'package.json'), f.read('package.json').replace('"name": "shop"', '"name": "shop",\n  "version": "2.0.0"'))
    expect(await undo(f.context())).toBe(EXIT.ok)
    expect(f.read('package.json')).toBe(pkg.replace('"name": "shop"', '"name": "shop",\n  "version": "2.0.0"'))
    expect(f.read('patches/react@19.3.0.patch')).toBe('mine\n')
    expect(existsSync(join(f.app, 'patches/nuib'))).toBe(false)
    expect(text(f.out)).toContain('nuib patches: package.json differs from before nuib patches install only by changes made after it; the nuib entries were removed.')
  })

  test('a second undo is a no-op with exit 0', async () => {
    const f = await appFixture()
    await install(f.context())
    await undo(f.context())
    const before = snapshot(f.app)
    f.out.length = 0
    expect(await undo(f.context())).toBe(EXIT.ok)
    expect(snapshot(f.app)).toEqual(before)
    expect(f.runner.calls).toBe(2)
    expect(text(f.out)).toBe('nuib patches: nothing to undo: no Fixture UI 1.0 patches from nuib are installed.')
  })

  test('works from a partial state: one key and one file already gone', async () => {
    const f = await appFixture()
    await install(f.context())
    writeFileSync(join(f.app, 'package.json'), f.read('package.json').replace(`,\n    "${keyA}": "${valueA}"`, ''))
    rmSync(join(f.app, `patches/nuib/${patchFileName(beta)}`))
    expect(await undo(f.context())).toBe(EXIT.ok)
    expect(f.read('package.json')).toBe(defaultPackageJson)
    expect(existsSync(join(f.app, 'patches'))).toBe(false)
    expectPristine(f)
  })

  test('works from a partial state: the state file is missing but our entries and files are there', async () => {
    const f = await appFixture()
    await install(f.context())
    rmSync(join(f.app, 'patches/nuib/state.json'))
    expect(await undo(f.context())).toBe(EXIT.ok)
    expect(f.read('package.json')).toBe(defaultPackageJson)
    expect(existsSync(join(f.app, 'patches/nuib'))).toBe(false)
    expectPristine(f)
  })

  test('a failing bun install keeps the state so the next undo finishes the job', async () => {
    const f = await appFixture()
    await install(f.context())
    f.runner.fail = 'network down'
    expect(await undo(f.context())).toBe(EXIT.error)
    expect(text(f.out)).toContain('nuib patches: bun install failed (exit 1):\nnetwork down\n')
    expect(text(f.out)).toContain('The nuib entries are removed from package.json, but node_modules still has the patched files. Fix the problem and run nuib patches undo again.')
    expect(existsSync(join(f.app, 'patches/nuib/state.json'))).toBe(true)
    f.runner.fail = undefined
    f.out.length = 0
    expect(await undo(f.context())).toBe(EXIT.ok)
    expect(f.read('package.json')).toBe(defaultPackageJson)
    expect(existsSync(join(f.app, 'patches'))).toBe(false)
    expectPristine(f)
  })
})
