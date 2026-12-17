import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { discoverContracts, generateContracts, readProjectContracts } from '../../src/contracts/generator'
import { leaveOutAndroidModules, leftOutIOSModules, leftOutModule } from '../../src/platform/left-out-modules'
import { projectModules } from '../../src/platform/project-modules'
import { contractsProject, ORDERS_CONTRACT } from '../contracts/fixture'

/*
 * The contract library's Nitro module is left out of the binary on both platforms. These tests run the real
 * `nitro-ui prepare` (the one examples/surfaces installs) on a project that depends on nitro-links and on a copy of
 * nitro-ui-brownfield-contract as a registry install has it, then feed what it wrote to the functions that decide
 * what the iOS staging package links and registers and what the Android packaging build compiles.
 */

type State = 'no contract file' | 'contract files, nothing generated' | 'one contract generated'

/** A prepared project in one of the three states; `contract: false`: the same project without the library or a contract file. */
async function preparedProject(state: State, contract = true) {
  const files: Record<string, string> = state === 'no contract file' || !contract ? {} : { 'src/orders.contract.ts': ORDERS_CONTRACT }
  const { project, library } = await contractsProject(files, { install: contract ? 'installed' : 'none' })
  const manifest = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'))
  manifest.dependencies = { 'nitro-links': '0.6.1', 'nitro-ui-cli': '0.6.1', ...(contract ? { 'nitro-ui-brownfield-contract': '0.1.1' } : {}) }
  await writeFile(join(project, 'package.json'), JSON.stringify(manifest))
  await writeFile(join(project, 'app.json'), JSON.stringify({ name: 'Shop', ios: { project: 'ios/Shop.xcodeproj' }, android: { project: 'android' } }))
  await mkdir(join(project, 'ios/Shop.xcodeproj'), { recursive: true })
  await mkdir(join(project, 'android'))
  if (state === 'one contract generated' && contract) {
    const discovery = discoverContracts(project)
    if (discovery.state !== 'contracts') throw new Error(`expected contracts, got ${discovery.state}`)
    await generateContracts(project, await readProjectContracts(project, discovery.library, discovery.files))
  }
  const prepare = spawnSync('bun', [join(project, 'node_modules/nitro-ui-cli/src/cli.ts'), 'prepare'], { cwd: project, encoding: 'utf8' })
  if (prepare.status !== 0) throw new Error(`nitro-ui prepare exited with ${prepare.status}:\n${prepare.stdout}\n${prepare.stderr}`)
  return { project, library }
}

const read = (path: string) => readFile(path, 'utf8')

describe('the contract module is left out of the binary', () => {
  test('decided by the package name: the contract library is left out, another Nitro module is not', async () => {
    const { project, library } = await preparedProject('no contract file')
    expect(leftOutModule(library!)).toEqual({
      directory: library!,
      appleModule: 'NitroBrownfieldContractCore',
      wrapper: 'app-nitrobrownfieldcontractcore',
      namespace: 'nitrouibrownfieldcontract',
      androidLibrary: 'NitroBrownfieldContractCore',
    })
    expect(leftOutModule(join(project, 'node_modules/nitro-links'))).toBeUndefined()
  }, 60_000)

  for (const state of ['no contract file', 'contract files, nothing generated', 'one contract generated'] as const) {
    test(`${state}: nitro-ui prepare lists the module, and the iOS binary neither stages, links nor registers it`, async () => {
      const { project } = await preparedProject(state)
      const native = join(project, '.nitro/native')
      const entries = (await readdir(native)).sort()
      const appPackage = await read(join(project, '.nitro/app/Package.swift'))
      const appSource = await read(join(project, '.nitro/app/Sources/NitroUIApp.cpp'))
      // What nitro-ui prepare wrote: the contract module next to nitro-links.
      expect(entries).toContain('app-nitrobrownfieldcontractcore')
      expect(appPackage).toContain('.product(name: "NitroBrownfieldContractCore", package: "app-nitrobrownfieldcontractcore")')
      expect(appSource).toContain('margelo::nitro::nitrouibrownfieldcontract::registerHybridClasses();')

      const leftOut = await leftOutIOSModules(native, entries)
      expect(leftOut.map((module) => module.wrapper)).toEqual(['app-nitrobrownfieldcontractcore'])
      const modules = projectModules(appPackage, appSource, leftOut)
      expect(modules.packages).toEqual([{ package: 'app-nitrolinks', product: 'NitroLinks' }])
      expect(modules.source).toContain('margelo::nitro::links::registerHybridClasses();')
      expect(modules.source).not.toContain('NitroBrownfieldContractCore')
      expect(modules.source).not.toContain('nitrouibrownfieldcontract')
    }, 60_000)

    test(`${state}: the Android build gets the prepared files of a project without the contract library`, async () => {
      const { project } = await preparedProject(state)
      const { project: without } = await preparedProject(state, false)
      const config = (root: string) => join(root, '.nitro/android')
      expect(await read(join(config(project), 'modules.cmake'))).toContain('add_library(NitroBrownfieldContractCore STATIC)')

      const leftOut = await leaveOutAndroidModules(config(project))
      expect(leftOut.map((module) => module.androidLibrary)).toEqual(['NitroBrownfieldContractCore'])
      for (const name of ['modules.cmake', 'NitroUIAppOnLoad.cpp']) {
        expect(await read(join(config(project), name))).toBe(await read(join(config(without), name)))
      }
      const modules = async (root: string) => JSON.parse(await read(join(config(root), 'packages.json'))).modules
      expect(await modules(project)).toEqual(await modules(without))
      expect((await modules(project)).map((module: { name: string }) => module.name)).toEqual(['NitroLinks'])
      // A second pass finds nothing left to leave out.
      expect(await leaveOutAndroidModules(config(project))).toEqual([])
    }, 60_000)
  }
})

test('a module missing from the prepared Android files is a format change, not a silent pass', async () => {
  const { withoutAndroidModules } = await import('../../src/platform/left-out-modules')
  const module = { directory: '/m', appleModule: 'M', wrapper: 'app-m', namespace: 'm', androidLibrary: 'M' }
  expect(() => withoutAndroidModules({ packages: '{"modules":[]}', modulesCmake: '', onLoad: '' }, [module])).toThrow(
    'nitro-ui prepare listed the Nitro module M in a format nuib package does not read (.nitro/android/modules.cmake, NitroUIAppOnLoad.cpp)',
  )
})
