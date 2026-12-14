import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { moduleSetupOf } from '../../src/platform/module-setup'

const library = resolve(import.meta.dir, '../../../nitro-ui-brownfield')

describe('the module setup nuib package reads from the library', () => {
  test("returns the library generator's text and its warning for a module it does not know", async () => {
    const root = mkdtempSync(join(tmpdir(), 'nuib-cli-module-setup-'))
    try {
      const modules = ['nitro-links', 'fake-module'].map((name) => ({ directory: join(root, 'node_modules', name), name }))
      const initializers = ['com.margelo.nitro.links.LinksModule', 'com.example.fake.FakeModule']
      modules.forEach((module, index) => {
        mkdirSync(module.directory, { recursive: true })
        writeFileSync(join(module.directory, 'package.json'), JSON.stringify({ name: module.name, nitroUI: { android: { activityInitializer: initializers[index] } } }))
      })
      writeFileSync(join(root, 'packages.json'), JSON.stringify({ modules }))

      const setup = await moduleSetupOf(library, root)
      expect(setup.path).toBe('nitroui/brownfield/generated/GeneratedModuleSetup.kt')
      expect(setup.text).toContain('    com.margelo.nitro.links.HybridLinking.initialize(application)')
      expect(setup.warnings).toHaveLength(1)
      expect(setup.warnings[0]).toStartWith('WARNING fake-module sets itself up from NitroActivity.onCreate (com.example.fake.FakeModule)')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('a library without the generator is refused with the version it has and the one it needs', async () => {
    const old = mkdtempSync(join(tmpdir(), 'nuib-cli-old-library-'))
    try {
      writeFileSync(join(old, 'package.json'), JSON.stringify({ name: 'nitro-ui-brownfield', version: '0.1.1' }))
      await expect(moduleSetupOf(old, old)).rejects.toThrow(
        `The installed nitro-ui-brownfield (version 0.1.1, ${old}) has no scripts/android/module-setup.mjs, which this nitro-ui-brownfield-cli needs to package for Android. Versions after 0.1.1 have it: install the nitro-ui-brownfield version with the same number as nitro-ui-brownfield-cli.`,
      )
    } finally {
      rmSync(old, { recursive: true, force: true })
    }
  })
})
