import { describe, expect, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { verifyNodeModules } from '../scripts/patched-dependencies'
import { EXIT, install } from '../src/patches/commands'
import { loadManifest } from '../src/patches/manifest'
import { alpha, appFixture, beta } from '../src/patches/test/fixture'

// `patched-dependencies.ts verify` is CI's guard: Bun installs a package unpatched, with exit 0, when its version does
// not match the patchedDependencies key. It passes only when every installed copy is patched at the supported version.

describe('patched-dependencies verify', () => {
  test('fails on original packages, passes once they are patched', async () => {
    const f = await appFixture()
    const manifest = await loadManifest(f.patchSet)
    const before = verifyNodeModules(f.app, manifest)
    expect(before.ok).toBe(false)
    expect(before.lines).toContain(`  ${alpha.name}@${alpha.version} (node_modules/${alpha.name}): NOT patched`)
    expect(await install(f.context())).toBe(EXIT.ok)
    expect(verifyNodeModules(f.app, manifest)).toEqual({
      ok: true,
      lines: [`  ${beta.name}@${beta.version} (node_modules/${beta.name}): patched`, `  ${alpha.name}@${alpha.version} (node_modules/${alpha.name}): patched`],
    })
  })

  test('fails on a package at another version, and on a missing one', async () => {
    const f = await appFixture({ versions: { [alpha.name]: '1.0.1' } })
    const manifest = await loadManifest(f.patchSet)
    const wrong = verifyNodeModules(f.app, manifest)
    expect(wrong.ok).toBe(false)
    expect(wrong.lines).toContain(`  ${alpha.name}@1.0.1 (node_modules/${alpha.name}): not the supported version ${alpha.version}, so Bun did not patch it`)
    rmSync(join(f.app, 'node_modules', beta.name), { recursive: true })
    expect(verifyNodeModules(f.app, manifest).lines).toContain(`  ${beta.name}: not installed, supported ${beta.version}`)
  })
})
