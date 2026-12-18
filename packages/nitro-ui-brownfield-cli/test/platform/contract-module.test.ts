import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { cp, mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { discoverContracts, generateContracts, readProjectContracts } from '../../src/contracts/generator'
import { applyAndroidContractModule, contractModule, iosContractModule, withoutAndroidModule, wrapperModuleDirectory } from '../../src/platform/contract-module'
import { projectModules } from '../../src/platform/project-modules'
import { contractsProject, ORDERS_CONTRACT } from '../contracts/fixture'

/*
 * The contract library's Nitro module in the binaries: compiled in for a project with contracts, absent from both
 * binaries without (the Android decision in detail: android-modules.test.ts). These tests run the real `nitro-ui
 * prepare` (the one examples/surfaces installs) on a project that depends on nitro-links and on a copy of
 * nitro-ui-brownfield-contract as a registry install has it, then feed what it wrote to the functions that decide what
 * the iOS staging package links and registers and what the Android packaging build compiles.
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

describe('the contract module in the binary', () => {
  test('decided by the package name: the contract library is the contract module, another Nitro module never', async () => {
    const { project, library } = await preparedProject('no contract file')
    expect(contractModule(library!)).toEqual({
      directory: library!,
      appleModule: 'NitroBrownfieldContractCore',
      wrapper: 'app-nitrobrownfieldcontractcore',
      namespace: 'nitrouibrownfieldcontract',
      androidLibrary: 'NitroBrownfieldContractCore',
    })
    expect(contractModule(join(project, 'node_modules/nitro-links'))).toBeUndefined()
  }, 60_000)

  for (const state of ['no contract file', 'contract files, nothing generated', 'one contract generated'] as const) {
    test(`${state}: nitro-ui prepare lists the module; the iOS binary neither stages nor registers its prepared package, and compiles it in only with contracts`, async () => {
      const { project, library } = await preparedProject(state)
      const native = join(project, '.nitro/native')
      const entries = (await readdir(native)).sort()
      const appPackage = await read(join(project, '.nitro/app/Package.swift'))
      const appSource = await read(join(project, '.nitro/app/Sources/NitroUIApp.cpp'))
      // What nitro-ui prepare wrote: the contract module next to nitro-links.
      expect(entries).toContain('app-nitrobrownfieldcontractcore')
      expect(appPackage).toContain('.product(name: "NitroBrownfieldContractCore", package: "app-nitrobrownfieldcontractcore")')
      expect(appSource).toContain('margelo::nitro::nitrouibrownfieldcontract::registerHybridClasses();')

      const contract = await iosContractModule(native, entries, state === 'one contract generated' ? library! : undefined)
      expect(contract.prepared?.wrapper).toBe('app-nitrobrownfieldcontractcore')
      expect(contract.compiledIn?.wrapper).toBe(state === 'one contract generated' ? 'app-nitrobrownfieldcontractcore' : undefined)
      // Its autolinking registers it when the binary loads (scripts/ios/binary-package.swift): never a second time.
      const modules = projectModules(appPackage, appSource, [contract.prepared!])
      expect(modules.packages).toEqual([{ package: 'app-nitrolinks', product: 'NitroLinks' }])
      expect(modules.source).toContain('margelo::nitro::links::registerHybridClasses();')
      expect(modules.source).not.toContain('NitroBrownfieldContractCore')
      expect(modules.source).not.toContain('nitrouibrownfieldcontract')
    }, 60_000)
  }
})

/** What each platform does with the contract module of a prepared project: whether the binary carries it, and whether it is kept out. */
async function contractModuleInBinaries(project: string, generated: string | undefined) {
  const native = join(project, '.nitro/native')
  const entries = (await readdir(native)).sort()
  const appPackage = await read(join(project, '.nitro/app/Package.swift'))
  const appSource = await read(join(project, '.nitro/app/Sources/NitroUIApp.cpp'))
  // iOS: compiled in from the binary manifest's targets, or absent; never linked from the package nitro-ui prepare wrote.
  const ios = await iosContractModule(native, entries, generated)
  const iosLinked = await Promise.all(projectModules(appPackage, appSource, [ios.prepared!]).packages.map(async (entry) => (await wrapperModuleDirectory(native, entry.package))!))
  // Android: compiled in as the fourth Gradle project with the prepared files untouched, or stripped from them.
  const config = join(project, '.nitro/android')
  const android = await applyAndroidContractModule(config, generated)
  const androidListed = (JSON.parse(await read(join(config, 'packages.json'))).modules as { directory: string }[]).map((module) => module.directory)
  const directory = ios.prepared!.directory
  return {
    ios: { compiledIn: ios.compiledIn?.directory === directory, keptOut: ios.compiledIn === undefined && !iosLinked.includes(directory) },
    android: { compiledIn: android.contractLibrary === directory && androidListed.includes(directory), keptOut: android.stripped?.directory === directory && !androidListed.includes(directory) },
  }
}

describe('the contract module is either in a binary or kept out of it, never both', () => {
  for (const [state, hasContracts] of [
    ['no contract file', false],
    ['one contract generated', true],
  ] as const) {
    test(`${state}: on iOS and on Android`, async () => {
      const { project, library } = await preparedProject(state)
      const both = await contractModuleInBinaries(project, hasContracts ? library! : undefined)
      expect(both).toEqual({
        ios: { compiledIn: hasContracts, keptOut: !hasContracts },
        android: { compiledIn: hasContracts, keptOut: !hasContracts },
      })
    }, 60_000)
  }

  test('contracts without a prepared contract module stop the iOS run instead of packaging none of their code', async () => {
    const { project } = await preparedProject('no contract file', false)
    const native = join(project, '.nitro/native')
    const entries = (await readdir(native)).sort()
    expect(await iosContractModule(native, entries, undefined)).toEqual({ prepared: undefined, compiledIn: undefined })
    await expect(iosContractModule(native, entries, '/nowhere/nitro-ui-brownfield-contract')).rejects.toThrow(
      "The project has contracts, but nitro-ui prepare listed no Nitro module of nitro-ui-brownfield-contract: declare it in the project's dependencies and install",
    )
  }, 60_000)

  test('contracts generated into another copy of the library stop the iOS run instead of compiling the listed copy', async () => {
    const { project, library } = await preparedProject('one contract generated')
    const native = join(project, '.nitro/native')
    const entries = (await readdir(native)).sort()
    const nested = join(project, 'node_modules/some-package/node_modules/nitro-ui-brownfield-contract')
    await cp(library!, nested, { recursive: true })
    // The expected text is built before the call: an await between creating the rejected promise and attaching the
    // matcher's handler leaves the rejection unhandled for that time, which Bun reports as an error of the test.
    const expected = `nitro-ui prepare listed the Nitro module of nitro-ui-brownfield-contract in ${await realpath(library!)}, but the contracts were generated into ${await realpath(nested)}`
    await expect(iosContractModule(native, entries, nested)).rejects.toThrow(expected)
    expect((await iosContractModule(native, entries, library!)).compiledIn?.directory).toBe(library!)
  }, 60_000)
})

test('a module missing from the prepared Android files is a format change, not a silent pass', async () => {
  const module = { directory: '/m', appleModule: 'M', wrapper: 'app-m', namespace: 'm', androidLibrary: 'M' }
  expect(() => withoutAndroidModule({ packages: '{"modules":[]}', modulesCmake: '', onLoad: '' }, module)).toThrow(
    'nitro-ui prepare listed the Nitro module M in a format nuib package does not read (.nitro/android/modules.cmake, NitroUIAppOnLoad.cpp)',
  )
})
