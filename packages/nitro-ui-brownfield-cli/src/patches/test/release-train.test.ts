import { describe, expect, test } from 'bun:test'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { EXIT, install, verify } from '../commands'
import { alpha, appFixture, beta, snapshot, text } from './fixture'

// The wrong-version refusal also moves the other packages of the same release the app lists (recognized by the
// repository their installed package.json names, the same as the patched packages', and by their installed version,
// the mismatching one), and names which dependency of the app pulls an old duplicate copy of a patched package.

const REPO = { type: 'git', url: 'git+https://github.com/example/fixture-ui.git', directory: 'packages/x' }
const OTHER_REPO = { type: 'git', url: 'https://github.com/example/other.git' }
const OLD = '0.9.0'

/** Writes a package.json (and nothing else) for an installed package. */
function writePackage(dir: string, name: string, version: string, extra: Record<string, unknown> = {}) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version, ...extra }, null, 2) + '\n')
}

/** The patched fixture packages, rewritten to name the shared repository (their files stay). */
function withRepository(copies: { pkg: { name: string }; dir: string; version: string }[]) {
  for (const copy of copies) writePackage(copy.dir, copy.pkg.name, copy.version, { repository: REPO })
}

const appJson = (dependencies: Record<string, string>, devDependencies: Record<string, string> = {}) =>
  JSON.stringify({ name: 'shop', private: true, dependencies, devDependencies }, null, 2) + '\n'

const head = 'nuib patches: this release of nuib supports Fixture UI 1.0 only. These packages are not at the supported version:'
const fix = 'Nothing was changed. Install the supported versions with this one command (a dev dependency stays a dev dependency):'

describe('wrong version: the other packages of the same release', () => {
  test('moves every direct dependency from the same repository at the mismatching version, dev ones included; nothing else', async () => {
    const f = await appFixture({
      versions: { [alpha.name]: OLD },
      packageJson: appJson(
        { [alpha.name]: OLD, 'fixture-core': OLD, 'other-lib': OLD, 'fixture-old': '0.8.0', 'fixture-norepo': OLD },
        { [beta.name]: beta.version, '@fixture/tools': OLD },
      ),
    })
    withRepository(f.copies)
    const modules = join(f.app, 'node_modules')
    writePackage(join(modules, 'fixture-core'), 'fixture-core', OLD, { repository: REPO })
    writePackage(join(modules, '@fixture/tools'), '@fixture/tools', OLD, { repository: { ...REPO, url: 'https://github.com/Example/fixture-ui' } })
    writePackage(join(modules, 'other-lib'), 'other-lib', OLD, { repository: OTHER_REPO })
    writePackage(join(modules, 'fixture-old'), 'fixture-old', '0.8.0', { repository: REPO })
    writePackage(join(modules, 'fixture-norepo'), 'fixture-norepo', OLD)
    const before = snapshot(f.app)
    expect(await install(f.context())).toBe(EXIT.wrongVersion)
    expect(snapshot(f.app)).toEqual(before)
    expect(text(f.out)).toBe(
      [
        head,
        `  ${alpha.name}: installed ${OLD}, supported ${alpha.version}`,
        fix,
        `  bun add --exact ${alpha.name}@${alpha.version} @fixture/tools@${alpha.version} fixture-core@${alpha.version}`,
        `It also moves @fixture/tools and fixture-core: your app lists them at ${OLD} and they are published from the same repository, so moving only the packages above can leave ${OLD} copies of them installed.`,
        'then run: nuib patches install',
      ].join('\n'),
    )
  })

  test('without a repository on the patched packages, the message names only the patched packages', async () => {
    const f = await appFixture({ versions: { [alpha.name]: OLD }, packageJson: appJson({ [alpha.name]: OLD, 'fixture-core': OLD }) })
    writePackage(join(f.app, 'node_modules/fixture-core'), 'fixture-core', OLD, { repository: REPO })
    expect(await install(f.context())).toBe(EXIT.wrongVersion)
    expect(text(f.out)).toContain(`  bun add --exact ${alpha.name}@${alpha.version}\nthen run: nuib patches install`)
  })
})

describe('wrong version: a patched package installed at two versions', () => {
  test('hoisted: names the direct dependency that nests the old copy, and moves it when it is of the same release', async () => {
    const f = await appFixture({ packageJson: appJson({ [alpha.name]: alpha.version, 'fixture-core': OLD }, { [beta.name]: beta.version }) })
    withRepository(f.copies)
    const core = join(f.app, 'node_modules/fixture-core')
    writePackage(core, 'fixture-core', OLD, { repository: REPO, dependencies: { [alpha.name]: OLD } })
    writePackage(join(core, 'node_modules', alpha.name), alpha.name, OLD, { repository: REPO })
    expect(await install(f.context())).toBe(EXIT.wrongVersion)
    expect(text(f.out)).toBe(
      [
        head,
        `  ${alpha.name}: installed ${alpha.version} and ${OLD} (${OLD} through fixture-core@${OLD}), supported ${alpha.version}`,
        fix,
        `  bun add --exact ${alpha.name}@${alpha.version} fixture-core@${alpha.version}`,
        `It also moves fixture-core: your app lists it at ${OLD} and it is published from the same repository, so moving only the packages above can leave ${OLD} copies of them installed.`,
        'then run: nuib patches install',
      ].join('\n'),
    )
  })

  test('hoisted: a transitive puller is traced to the direct dependency; one the command does not move is named with what to do', async () => {
    const f = await appFixture({ packageJson: appJson({ [alpha.name]: alpha.version, 'app-lib': '3.0.0' }, { [beta.name]: beta.version }) })
    withRepository(f.copies)
    const modules = join(f.app, 'node_modules')
    writePackage(join(modules, 'app-lib'), 'app-lib', '3.0.0', { repository: OTHER_REPO, dependencies: { 'deep-lib': '^1.0.0' } })
    writePackage(join(modules, 'deep-lib'), 'deep-lib', '1.2.0', { dependencies: { [alpha.name]: OLD } })
    writePackage(join(modules, 'deep-lib/node_modules', alpha.name), alpha.name, OLD, { repository: REPO })
    expect(await install(f.context())).toBe(EXIT.wrongVersion)
    expect(text(f.out)).toBe(
      [
        head,
        `  ${alpha.name}: installed ${alpha.version} and ${OLD} (${OLD} through app-lib@3.0.0), supported ${alpha.version}`,
        fix,
        `  bun add --exact ${alpha.name}@${alpha.version}`,
        'app-lib@3.0.0 also pulls an old copy, and this command does not move it: upgrade it to a release made for Fixture UI 1.0.',
        'then run: nuib patches install',
      ].join('\n'),
    )
  })

  test('isolated: the old copy in node_modules/.bun is traced through the store links to the direct dependency', async () => {
    const f = await appFixture({ layout: 'isolated', packageJson: appJson({ [alpha.name]: alpha.version, 'fixture-core': OLD }, { [beta.name]: beta.version }) })
    withRepository(f.copies)
    const store = join(f.app, 'node_modules/.bun')
    const coreDir = join(store, `fixture-core@${OLD}+feedbeef/node_modules/fixture-core`)
    const oldAlpha = join(store, `${alpha.name}@${OLD}+feedbeef/node_modules/${alpha.name}`)
    writePackage(coreDir, 'fixture-core', OLD, { repository: REPO, dependencies: { [alpha.name]: OLD } })
    writePackage(oldAlpha, alpha.name, OLD, { repository: REPO })
    symlinkSync(oldAlpha, join(store, `fixture-core@${OLD}+feedbeef/node_modules/${alpha.name}`))
    symlinkSync(coreDir, join(f.app, 'node_modules/fixture-core'))
    expect(await verify(f.context())).toBe(EXIT.wrongVersion)
    const out = text(f.out)
    expect(out).toContain(`  ${alpha.name}: installed ${alpha.version} and ${OLD} (${OLD} through fixture-core@${OLD}), supported ${alpha.version}`)
    expect(out).toContain(`  bun add --exact ${alpha.name}@${alpha.version} fixture-core@${alpha.version}\nIt also moves fixture-core:`)
    expect(out).toEndWith('then run: nuib patches verify')
  })

  test('a duplicate whose puller cannot be found keeps the plain line', async () => {
    const f = await appFixture()
    writePackage(join(f.app, 'node_modules/stray'), 'stray', '1.0.0')
    writePackage(join(f.app, 'node_modules/stray/node_modules', alpha.name), alpha.name, OLD)
    expect(await install(f.context())).toBe(EXIT.wrongVersion)
    expect(text(f.out)).toContain(`  ${alpha.name}: installed ${alpha.version} and ${OLD}, supported ${alpha.version}`)
  })
})

describe("Bun's isolated store after an upgrade", () => {
  /** A bun.lock text that lists exactly these name@version entries, the way Bun writes them. */
  const lock = (entries: string[]) =>
    `{\n  "lockfileVersion": 1,\n  "workspaces": {},\n  "packages": {\n${entries.map((e) => `    "${e.slice(0, e.lastIndexOf('@'))}": ["${e}", "", {}, "sha512-x"],`).join('\n')}\n  }\n}\n`

  test('a store entry bun.lock no longer lists (Bun leaves it behind) is not an installed copy', async () => {
    const f = await appFixture({ layout: 'isolated' })
    const orphan = join(f.app, `node_modules/.bun/${alpha.name}@${OLD}+feedbeef/node_modules/${alpha.name}`)
    writePackage(orphan, alpha.name, OLD)
    writeFileSync(join(f.app, 'bun.lock'), lock([`${alpha.name}@${alpha.version}`, `${beta.name}@${beta.version}`]))
    expect(await install(f.context())).toBe(EXIT.ok)
  })

  test('a store entry bun.lock lists is still an installed copy', async () => {
    const f = await appFixture({ layout: 'isolated' })
    writePackage(join(f.app, `node_modules/.bun/${alpha.name}@${OLD}+feedbeef/node_modules/${alpha.name}`), alpha.name, OLD)
    writeFileSync(join(f.app, 'bun.lock'), lock([`${alpha.name}@${alpha.version}`, `${alpha.name}@${OLD}`, `${beta.name}@${beta.version}`]))
    expect(await install(f.context())).toBe(EXIT.wrongVersion)
    expect(text(f.out)).toContain(`  ${alpha.name}: installed ${alpha.version} and ${OLD}, supported ${alpha.version}`)
  })
})
