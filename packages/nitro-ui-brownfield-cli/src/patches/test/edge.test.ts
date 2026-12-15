import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { EXIT, install, patchesCommand, status, undo, verify } from '../commands'
import { patchedDependenciesOf } from '../json-text'
import { alpha, appFixture, beta, defaultPackageJson, patchFileName, snapshot, text } from './fixture'

// Edge cases of install, verify, undo and the messages: ownership of files at our destination, interrupted commands, every refusal that guards a
// write, and package.json shapes that must survive install + undo byte for byte.

const keyA = `${alpha.name}@${alpha.version}`
const keyB = `${beta.name}@${beta.version}`
const valueA = `patches/nuib/${patchFileName(alpha)}`

function editState(f: { app: string }, change: (state: Record<string, any>) => void) {
  const path = join(f.app, 'patches/nuib/state.json')
  const state = JSON.parse(readFileSync(path, 'utf8'))
  change(state)
  writeFileSync(path, JSON.stringify(state, null, 2) + '\n')
}

describe('ownership', () => {
  test('a foreign file at our destination, with no state and no entries, is not ours: verify says not installed, undo leaves it', async () => {
    const f = await appFixture()
    mkdirSync(join(f.app, 'patches/nuib'), { recursive: true })
    writeFileSync(join(f.app, valueA), 'someone else\n')
    expect(await verify(f.context())).toBe(EXIT.notInstalled)
    f.out.length = 0
    const before = snapshot(f.app)
    expect(await undo(f.context())).toBe(EXIT.ok)
    expect(text(f.out)).toBe('nuib patches: nothing to undo: no Fixture UI 1.0 patches from nuib are installed.')
    expect(snapshot(f.app)).toEqual(before)
  })

  test('undo never deletes a file a tampered state file lists outside patches/nuib/', async () => {
    const f = await appFixture()
    await install(f.context())
    editState(f, (state) => (state.files['bun.lock'] = 'x'.repeat(64)))
    expect(await undo(f.context())).toBe(EXIT.ok)
    expect(existsSync(join(f.app, 'bun.lock'))).toBe(true)
    expect(f.read('package.json')).toBe(defaultPackageJson)
  })
})

describe('interrupted install', () => {
  async function interrupted() {
    const f = await appFixture()
    await install(f.context())
    // As if install stopped after copying the files, before editing package.json.
    writeFileSync(join(f.app, 'package.json'), defaultPackageJson)
    editState(f, (state) => (state.phase = 'installing'))
    f.out.length = 0
    return f
  }

  test('verify reports it as out of sync', async () => {
    const f = await interrupted()
    expect(await verify(f.context())).toBe(EXIT.outOfSync)
    expect(text(f.out)).toContain('  an nuib patches install did not finish')
  })

  test('install resumes it', async () => {
    const f = await interrupted()
    expect(await install(f.context())).toBe(EXIT.ok)
    expect(Object.keys(patchedDependenciesOf(f.read('package.json')))).toEqual([keyB, keyA])
    expect(JSON.parse(f.read('patches/nuib/state.json')).phase).toBe('installed')
  })

  test('undo removes it', async () => {
    const f = await interrupted()
    expect(await undo(f.context())).toBe(EXIT.ok)
    expect(f.read('package.json')).toBe(defaultPackageJson)
    expect(existsSync(join(f.app, 'patches'))).toBe(false)
  })
})

describe('refusals that guard writes', () => {
  async function refused(f: Awaited<ReturnType<typeof appFixture>>, code: number, message: string) {
    const before = snapshot(f.app)
    f.out.length = 0
    expect(await install(f.context())).toBe(code)
    expect(snapshot(f.app)).toEqual(before)
    expect(text(f.out)).toBe(message)
  }

  test('state from another patch set', async () => {
    const f = await appFixture()
    await install(f.context())
    editState(f, (state) => {
      state.manifestSha256 = '0'.repeat(64)
      state.label = 'Fixture UI 0.9'
    })
    await refused(f, EXIT.outOfSync, 'nuib patches: patches/nuib/state.json records the Fixture UI 0.9 patch set from another nuib version. Run nuib patches undo, then nuib patches install. Nothing was changed.')
  })

  test('an unfinished undo', async () => {
    const f = await appFixture()
    await install(f.context())
    editState(f, (state) => (state.phase = 'undoing'))
    await refused(f, EXIT.outOfSync, 'nuib patches: an nuib patches undo did not finish. Run nuib patches undo first. Nothing was changed.')
  })

  test('an unreadable state file (verify and install)', async () => {
    const f = await appFixture()
    await install(f.context())
    writeFileSync(join(f.app, 'patches/nuib/state.json'), 'not json')
    const message = 'nuib patches: patches/nuib/state.json is not a state file this nuib can read. Restore it from version control, or delete it and run nuib patches undo.'
    f.out.length = 0
    expect(await verify(f.context())).toBe(EXIT.outOfSync)
    expect(text(f.out)).toBe(message)
    await refused(f, EXIT.outOfSync, message)
  })

  test('node_modules missing', async () => {
    const f = await appFixture()
    rmSync(join(f.app, 'node_modules'), { recursive: true })
    await refused(f, EXIT.error, `nuib patches: node_modules is missing in ${f.app}. Run bun install first, then nuib patches install.`)
  })

  test('a patched package that is not installed', async () => {
    const f = await appFixture()
    rmSync(join(f.app, 'node_modules', beta.name), { recursive: true })
    await refused(
      f,
      EXIT.wrongVersion,
      [
        'nuib patches: this release of nuib supports Fixture UI 1.0 only. These packages are not at the supported version:',
        `  ${beta.name}: not installed, supported ${beta.version}`,
        'Nothing was changed. Install the supported versions with this one command (a dev dependency stays a dev dependency):',
        `  bun add --exact ${keyB}`,
        'then run: nuib patches install',
      ].join('\n'),
    )
  })

  test('a workspace member (bun.lock in a parent directory)', async () => {
    const f = await appFixture({ lockfile: null })
    writeFileSync(join(dirname(f.app), 'bun.lock'), '{}\n')
    await refused(
      f,
      EXIT.error,
      `nuib patches: ${f.app} has no bun.lock but ${dirname(f.app)} has: Bun reads patchedDependencies only from the root package.json. Run nuib patches with --app ${dirname(f.app)}. Nothing was changed.`,
    )
  })

  test('verify and status in a workspace member name the root instead of reporting the packages as not installed', async () => {
    const f = await appFixture({ lockfile: null })
    writeFileSync(join(dirname(f.app), 'bun.lock'), '{}\n')
    // Bun hoists a member's dependencies to the root, so the member's own node_modules has none of the patched packages.
    rmSync(join(f.app, 'node_modules', alpha.name), { recursive: true })
    rmSync(join(f.app, 'node_modules', beta.name), { recursive: true })
    const message = `nuib patches: ${f.app} has no bun.lock but ${dirname(f.app)} has: Bun reads patchedDependencies only from the root package.json. Run nuib patches with --app ${dirname(f.app)}.`
    const before = snapshot(f.app)
    f.out.length = 0
    expect(await verify(f.context())).toBe(EXIT.error)
    expect(text(f.out)).toBe(message)
    f.out.length = 0
    expect(await status(f.context())).toBe(EXIT.ok)
    expect(text(f.out)).toBe(message)
    expect(snapshot(f.app)).toEqual(before)
  })
})

describe('bun install that runs but does not change the trees', () => {
  test('install exits 4 and says how to reinstall', async () => {
    const f = await appFixture()
    f.runner.noop = true
    expect(await install(f.context())).toBe(EXIT.partial)
    expect(text(f.out)).toContain(`  ${keyA}: not applied (the package has its original files)`)
    expect(text(f.out)).toContain('nuib patches: bun install ran, but the packages are not patched as expected. Reinstall them with: rm -rf node_modules && bun install, then run nuib patches verify.')
  })

  test('undo exits 4, keeps the state, and the next undo finishes', async () => {
    const f = await appFixture()
    await install(f.context())
    f.runner.noop = true
    f.out.length = 0
    expect(await undo(f.context())).toBe(EXIT.partial)
    expect(text(f.out)).toContain(`  ${keyA}: patched (4 files)`)
    expect(text(f.out)).toContain('nuib patches: bun install ran, but these packages still differ from the original. Reinstall them with: rm -rf node_modules && bun install, then run nuib patches undo again.')
    expect(JSON.parse(f.read('patches/nuib/state.json')).phase).toBe('undoing')
    f.runner.noop = false
    expect(await undo(f.context())).toBe(EXIT.ok)
    expect(existsSync(join(f.app, 'patches'))).toBe(false)
  })

  test('undo --no-install says to run bun install and undo again', async () => {
    const f = await appFixture()
    await install(f.context())
    f.out.length = 0
    expect(await undo(f.context({ runInstall: false }))).toBe(EXIT.ok)
    expect(text(f.out)).toContain('nuib patches: bun install was not run (--no-install). Run bun install, then nuib patches undo again to verify and remove patches/nuib/state.json.')
    expect(f.read('package.json')).toBe(defaultPackageJson)
    await f.runner(['bun', 'install'], f.app)
    expect(await undo(f.context())).toBe(EXIT.ok)
    expect(existsSync(join(f.app, 'patches'))).toBe(false)
  })
})

describe('usage errors', () => {
  test.each([
    [['install', '--frob'], 'nuib patches: unknown option "--frob" (nuib patches --help).'],
    [['install', '--app'], 'nuib patches: --app needs a value'],
    [['verify', '--dry-run'], 'nuib patches: --dry-run applies to install and undo only'],
  ])('%p', async (args, message) => {
    const out: string[] = []
    expect(await patchesCommand(args, '/nowhere', { print: (l) => out.push(l) })).toBe(EXIT.usage)
    expect(out.join('\n')).toBe(message)
  })
})

describe('package.json shapes survive install + undo byte for byte', () => {
  test.each([
    ['an empty block that is not the last member', '{\n  "name": "shop",\n  "patchedDependencies": {},\n  "dependencies": {\n    "fixture-alpha": "1.0.0"\n  }\n}\n'],
    ['a minified file with no trailing newline', '{"name":"shop","dependencies":{"fixture-alpha":"1.0.0"}}'],
    ['a user block that is not the last member', '{\n  "patchedDependencies": {\n    "react@19.3.0": "patches/react.patch"\n  },\n  "name": "shop"\n}\n'],
    ['comments and a trailing comma', '{\n  // the app\n  "name": "shop",\n  "patchedDependencies": {\n    "react@19.3.0": "patches/react.patch", // mine\n  },\n}\n'],
  ])('%s', async (_, packageJson) => {
    const f = await appFixture({ packageJson })
    expect(await install(f.context())).toBe(EXIT.ok)
    const entries = patchedDependenciesOf(f.read('package.json'))
    expect(entries[keyA]).toBe(valueA)
    expect(entries[keyB]).toBe(`patches/nuib/${patchFileName(beta)}`)
    expect(await install(f.context())).toBe(EXIT.ok)
    expect(await undo(f.context())).toBe(EXIT.ok)
    expect(f.read('package.json')).toBe(packageJson)
  })
})
