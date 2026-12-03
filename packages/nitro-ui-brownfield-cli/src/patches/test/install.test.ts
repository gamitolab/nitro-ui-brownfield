import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { EXIT, install, verify } from '../commands'
import { alpha, appFixture, beta, defaultPackageJson, patchFileName, snapshot, text } from './fixture'

// Install checks exact versions before writing, refuses conflicts without overwriting, copies the patches into
// patches/nuib/, adds only the missing patchedDependencies keys preserving every other byte of package.json, records
// state, runs bun install (or says to), verifies, and changes nothing the second time.

const keyA = `${alpha.name}@${alpha.version}`
const keyB = `${beta.name}@${beta.version}`
const valueA = `patches/nuib/${patchFileName(alpha)}`
const valueB = `patches/nuib/${patchFileName(beta)}`

describe('install', () => {
  test('applies: keys appended byte for byte, patches copied, state recorded, bun install run, trees verified', async () => {
    const f = await appFixture()
    const code = await install(f.context())
    expect(code).toBe(EXIT.ok)
    expect(f.read('package.json')).toBe(
      defaultPackageJson.replace(
        '"2.3.4"\n  }\n}\n',
        `"2.3.4"\n  },\n  "patchedDependencies": {\n    "${keyB}": "${valueB}",\n    "${keyA}": "${valueA}"\n  }\n}\n`,
      ),
    )
    expect(f.read(valueA)).toBe(readFileSync(join(f.patchSet, patchFileName(alpha)), 'utf8'))
    expect(f.read(valueB)).toBe(readFileSync(join(f.patchSet, patchFileName(beta)), 'utf8'))
    const state = JSON.parse(f.read('patches/nuib/state.json'))
    expect(state.keys).toEqual({ [keyB]: valueB, [keyA]: valueA })
    expect(state.createdBlock).toBe(true)
    expect(state.phase).toBe('installed')
    expect(f.runner.calls).toBe(1)
    expect(readFileSync(join(f.copies[0]!.dir, 'index.js'), 'utf8')).toBe(alpha.patched['index.js']!)
    expect(text(f.out)).toContain(`nuib patches: added 2 patchedDependencies entries to package.json: ${keyB}, ${keyA}`)
    expect(text(f.out)).toContain(`  ${keyA}: patched (4 files)`)
    expect(text(f.out)).toContain('nuib patches: Fixture UI 1.0 patches installed and verified.')
    expect(text(f.out)).toContain('Next: run nitro-ui prepare --clean')
  })

  test('is idempotent: a second run writes nothing and does not run bun install', async () => {
    const f = await appFixture()
    expect(await install(f.context())).toBe(EXIT.ok)
    const before = snapshot(f.app)
    f.out.length = 0
    expect(await install(f.context())).toBe(EXIT.ok)
    expect(snapshot(f.app)).toEqual(before)
    expect(f.runner.calls).toBe(1)
    expect(text(f.out)).toBe('nuib patches: Fixture UI 1.0 patches are already installed and verified. Nothing was changed.')
  })

  test('wrong version: names every package with installed and supported versions, the one supported release and one fix command; writes nothing', async () => {
    const f = await appFixture({ versions: { [alpha.name]: '1.0.1', [beta.name]: '2.4.0' } })
    const before = snapshot(f.app)
    expect(await install(f.context())).toBe(EXIT.wrongVersion)
    expect(snapshot(f.app)).toEqual(before)
    expect(f.runner.calls).toBe(0)
    expect(text(f.out)).toBe(
      [
        'nuib patches: this release of nuib supports Fixture UI 1.0 only. These packages are not at the supported version:',
        `  ${beta.name}: installed 2.4.0, supported ${beta.version}`,
        `  ${alpha.name}: installed 1.0.1, supported ${alpha.version}`,
        'Nothing was changed. Install the supported versions with this one command (a dev dependency stays a dev dependency):',
        `  bun add --exact ${beta.name}@${beta.version} ${alpha.name}@${alpha.version}`,
        'then run: nuib patches install',
      ].join('\n'),
    )
  })

  test('isolated layout: finds a transitive package in node_modules/.bun and checks its version', async () => {
    const f = await appFixture({ layout: 'isolated', versions: { [beta.name]: '2.4.0' } })
    expect(await install(f.context())).toBe(EXIT.wrongVersion)
    expect(text(f.out)).toContain(`  ${beta.name}: installed 2.4.0, supported ${beta.version}`)
    const ok = await appFixture({ layout: 'isolated' })
    expect(await install(ok.context())).toBe(EXIT.ok)
    expect(readFileSync(join(ok.copies[1]!.dir, 'src/index.ts'), 'utf8')).toBe(beta.patched['src/index.ts']!)
  })

  test('refuses, without writing, when the user already patches the same name@version', async () => {
    const pkg = defaultPackageJson.replace('\n}\n', `,\n  "patchedDependencies": {\n    "${keyA}": "patches/mine.patch"\n  }\n}\n`)
    const f = await appFixture({ packageJson: pkg })
    mkdirSync(join(f.app, 'patches'))
    writeFileSync(join(f.app, 'patches/mine.patch'), 'my own patch\n')
    const before = snapshot(f.app)
    expect(await install(f.context())).toBe(EXIT.conflict)
    expect(snapshot(f.app)).toEqual(before)
    expect(text(f.out)).toBe(
      `nuib patches: package.json already patches ${keyA} with patches/mine.patch. Bun allows one patch per package version, ` +
        'so the Fixture UI 1.0 patch cannot be added next to yours. Nothing was changed. Remove that entry from ' +
        'patchedDependencies (your patch file can stay), then run nuib patches install again.',
    )
  })

  test('refuses, without overwriting, a file at the destination that is not ours', async () => {
    const f = await appFixture()
    mkdirSync(join(f.app, 'patches/nuib'), { recursive: true })
    writeFileSync(join(f.app, valueA), 'someone else\n')
    const before = snapshot(f.app)
    expect(await install(f.context())).toBe(EXIT.conflict)
    expect(snapshot(f.app)).toEqual(before)
    expect(text(f.out)).toBe(
      `nuib patches: ${valueA} already exists and is not the file nuib installs (its content differs and ` +
        'patches/nuib/state.json does not record it). Nothing was changed. Move that file elsewhere, then run nuib patches install again.',
    )
  })

  test('keeps a user patch of another package and CRLF, tab-indented formatting byte for byte', async () => {
    const pkg = '{\r\n\t"name": "shop",\r\n\t"patchedDependencies": {\r\n\t\t"react@19.3.0": "patches/react@19.3.0.patch"\r\n\t},\r\n\t"dependencies": {\r\n\t\t"fixture-alpha": "1.0.0"\r\n\t}\r\n}'
    const f = await appFixture({ packageJson: pkg })
    expect(await install(f.context())).toBe(EXIT.ok)
    expect(f.read('package.json')).toBe(
      pkg.replace(
        '"patches/react@19.3.0.patch"\r\n',
        `"patches/react@19.3.0.patch",\r\n\t\t"${keyB}": "${valueB}",\r\n\t\t"${keyA}": "${valueA}"\r\n`,
      ),
    )
    expect(JSON.parse(f.read('patches/nuib/state.json')).createdBlock).toBe(false)
  })

  test('--no-install writes the entries and says to run bun install, then verify', async () => {
    const f = await appFixture()
    expect(await install(f.context({ runInstall: false }))).toBe(EXIT.ok)
    expect(f.runner.calls).toBe(0)
    expect(text(f.out)).toContain('nuib patches: bun install was not run (--no-install). Run bun install, then nuib patches verify.')
    expect(await verify(f.context())).toBe(EXIT.partial)
  })

  test('a failing bun install is reported with its output and what to do next', async () => {
    const f = await appFixture()
    f.runner.fail = 'error: failed applying patch file'
    expect(await install(f.context())).toBe(EXIT.error)
    expect(text(f.out)).toContain('nuib patches: bun install failed (exit 1):\nerror: failed applying patch file\n')
    expect(text(f.out)).toContain('The patch entries are in place. Fix the problem and run bun install, then nuib patches verify; or remove them with nuib patches undo.')
  })

  test('refuses an app another package manager manages', async () => {
    const f = await appFixture({ lockfile: 'package-lock.json' })
    const before = snapshot(f.app)
    expect(await install(f.context())).toBe(EXIT.error)
    expect(snapshot(f.app)).toEqual(before)
    expect(text(f.out)).toBe('nuib patches: this app has package-lock.json and no bun.lock. The Nitro UI patches are applied by Bun only (the Nitro UI CLI requires Bun). Nothing was changed.')
  })

  test('refuses a package.json it cannot parse, writing nothing', async () => {
    const f = await appFixture({ packageJson: '{ "name": "shop", }}' })
    expect(await install(f.context())).toBe(EXIT.error)
    expect(existsSync(join(f.app, 'patches'))).toBe(false)
    expect(text(f.out)).toStartWith('nuib patches: cannot read package.json: ')
  })
})

