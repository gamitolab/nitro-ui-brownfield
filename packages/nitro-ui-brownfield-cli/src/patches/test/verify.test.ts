import { describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { EXIT, install, status, verify } from '../commands'
import { alpha, appFixture, beta, patchFileName, snapshot, text } from './fixture'

// Verify hashes every patched file against the manifest and tells apart: not installed, installed and correct,
// partially applied (which package and file), wrong version, and state out of sync with package.json; each with
// its own exit code; and says when nitro-ui prepare --clean must run. It writes nothing.

const keyA = `${alpha.name}@${alpha.version}`
const valueA = `patches/nuib/${patchFileName(alpha)}`

async function installed() {
  const f = await appFixture()
  expect(await install(f.context())).toBe(EXIT.ok)
  f.out.length = 0
  return f
}

describe('verify', () => {
  test('not installed', async () => {
    const f = await appFixture()
    const before = snapshot(f.app)
    expect(await verify(f.context())).toBe(EXIT.notInstalled)
    expect(snapshot(f.app)).toEqual(before)
    expect(text(f.out)).toBe('nuib patches: the Fixture UI 1.0 patches are not installed. Install them with: nuib patches install')
  })

  test('installed and correct', async () => {
    const f = await installed()
    expect(await verify(f.context())).toBe(EXIT.ok)
    expect(text(f.out)).toBe(
      [`  ${beta.name}@${beta.version}: patched (1 file)`, `  ${keyA}: patched (4 files)`, 'nuib patches: the Fixture UI 1.0 patches are installed and verified.'].join('\n'),
    )
  })

  test('partially applied: names the package and the file', async () => {
    const f = await installed()
    writeFileSync(join(f.copies[0]!.dir, 'index.js'), alpha.pristine['index.js']!)
    expect(await verify(f.context())).toBe(EXIT.partial)
    expect(text(f.out)).toContain(`  ${keyA}: PARTIAL, 1 of 4 files differ from the patched content: index.js`)
    expect(text(f.out)).toContain('nuib patches: the Fixture UI 1.0 patches are partially applied. Reinstall the packages with: rm -rf node_modules && bun install')
  })

  test('entries present but bun install not run since: says to run bun install', async () => {
    const f = await installed()
    for (const copy of f.copies) for (const [path, content] of Object.entries(copy.pkg.pristine)) writeFileSync(join(copy.dir, path), content)
    rmSync(join(f.copies[0]!.dir, 'Sources/New.swift'))
    expect(await verify(f.context())).toBe(EXIT.partial)
    expect(text(f.out)).toContain(`  ${keyA}: not applied (the package has its original files)`)
    expect(text(f.out)).toContain('nuib patches: the patch entries are in package.json but not applied to node_modules. Run: bun install')
  })

  test('wrong version', async () => {
    const f = await installed()
    writeFileSync(join(f.copies[0]!.dir, 'package.json'), JSON.stringify({ name: alpha.name, version: '1.0.1' }))
    expect(await verify(f.context())).toBe(EXIT.wrongVersion)
    expect(text(f.out)).toContain(`  ${alpha.name}: installed 1.0.1, supported ${alpha.version}`)
    expect(text(f.out)).toContain(`  bun add --exact ${alpha.name}@${alpha.version}\nthen run: nuib patches verify`)
  })

  test('state out of sync with package.json', async () => {
    const f = await installed()
    writeFileSync(join(f.app, 'package.json'), f.read('package.json').replace(`,\n    "${keyA}": "${valueA}"`, ''))
    expect(await verify(f.context())).toBe(EXIT.outOfSync)
    expect(text(f.out)).toBe(
      [
        `  package.json has no patchedDependencies entry "${keyA}": "${valueA}" (patches/nuib/state.json records it)`,
        'nuib patches: package.json, patches/nuib/ and patches/nuib/state.json disagree. Restore them with nuib patches install, or remove them with nuib patches undo.',
      ].join('\n'),
    )
  })

  test('a modified patch file is out of sync', async () => {
    const f = await installed()
    writeFileSync(join(f.app, valueA), 'edited\n')
    expect(await verify(f.context())).toBe(EXIT.outOfSync)
    expect(text(f.out)).toContain(`  ${valueA} differs from the patch nuib installs`)
  })

  test('says when nitro-ui prepare --clean must run: a copied file under .nitro/native is stale', async () => {
    const f = await installed()
    const native = join(f.app, '.nitro/native', alpha.name)
    mkdirSync(native, { recursive: true })
    writeFileSync(join(native, 'Package.swift'), alpha.pristine['Package.swift']!)
    symlinkSync(join(f.copies[0]!.dir, 'Sources'), join(native, 'Sources'))
    expect(await verify(f.context())).toBe(EXIT.prepareNeeded)
    expect(text(f.out)).toContain(`nuib patches: .nitro/native/${alpha.name}/Package.swift is older than the installed patches. Run: nitro-ui prepare --clean`)
    writeFileSync(join(native, 'Package.swift'), alpha.patched['Package.swift']!)
    f.out.length = 0
    expect(await verify(f.context())).toBe(EXIT.ok)
  })

  test('status prints the same report and always exits 0', async () => {
    const f = await appFixture()
    expect(await status(f.context())).toBe(EXIT.ok)
    expect(text(f.out)).toBe('nuib patches: the Fixture UI 1.0 patches are not installed. Install them with: nuib patches install')
  })
})
