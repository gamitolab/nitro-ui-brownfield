import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { androidPackagingInvocation } from '../../src/android'
import { discoverContracts, generateContracts, readProjectContracts } from '../../src/contracts/generator'
import { androidModules, leaveOutAndroidModules } from '../../src/platform/left-out-modules'
import type { Context } from '../../src/project'
import { contractsProject, ORDERS_CONTRACT } from '../contracts/fixture'

/*
 * The Android decision for the contract library's Nitro module: linked into the binary when the project has contracts
 * (the packaging build compiles the library as its fourth Gradle project), left out otherwise. These tests run the real
 * `nitro-ui prepare` (the one examples/surfaces installs) on a project that depends on nitro-links and on a copy of
 * nitro-ui-brownfield-contract as a registry install has it, then apply the decision to what it wrote and build the
 * packaging build's inputs from it, as `nuib package` does.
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
const config = (root: string) => join(root, '.nitro/android')
const preparedModules = async (root: string) => JSON.parse(await read(join(config(root), 'packages.json'))).modules as { name: string; directory: string }[]

/** The packaging build's inputs for `project` as the Android step builds them, with the decision's contract library. */
function invocationFor(project: string, contractLibrary: string | undefined) {
  const context = {
    project,
    config: { name: 'Shop', version: '1.0.0', android: { group: 'dev.example', artifact: 'shop-react' } },
    out: join(project, '.nuib/out'),
    cache: join(project, '.nuib/cache'),
    library: join(project, 'node_modules/nitro-ui-brownfield'),
    cli: join(project, 'node_modules/nitro-ui-cli/src/cli.ts'),
  } as unknown as Context
  return androidPackagingInvocation({ context, variant: 'release', abis: ['arm64-v8a'], repository: join(project, 'maven'), sources: join(project, 'facade'), kotlinPackageName: 'dev.example.shop', prefixMaps: [], contractLibrary })
}

/** Where the prepared files name the contract module: the three files that link and register it, each true or false. */
async function namedInPreparedFiles(project: string) {
  return {
    'packages.json': (await preparedModules(project)).some((module) => module.name === 'NitroBrownfieldContractCore'),
    'modules.cmake': (await read(join(config(project), 'modules.cmake'))).includes('target_link_libraries(NitroUIRuntime PRIVATE NitroBrownfieldContractCore)'),
    'NitroUIAppOnLoad.cpp': (await read(join(config(project), 'NitroUIAppOnLoad.cpp'))).includes('margelo::nitro::nitrouibrownfieldcontract::registerAllNatives();'),
  }
}

describe('the Android build links the contract module exactly when the project has contracts', () => {
  for (const [state, contracts] of [
    ['no contract file', false],
    ['contract files, nothing generated', false],
    ['one contract generated', true],
  ] as const) {
    test(`${state}: the module is either left out or linked, never both`, async () => {
      const { project, library } = await preparedProject(state)
      expect((await namedInPreparedFiles(project))['modules.cmake']).toBe(true) // what nitro-ui prepare wrote

      const decision = await leaveOutAndroidModules(config(project), contracts)
      const env = invocationFor(project, decision.contractLibrary).env!
      const leftOut = decision.leftOut.some((module) => module.androidLibrary === 'NitroBrownfieldContractCore')
      const linked = env.CONTRACT_LIBRARY !== undefined
      expect({ leftOut, linked }).toEqual({ leftOut: !contracts, linked: contracts })
      // Linked: its C++ and registration stay where prepare put them and the packaging build gets the library; left
      // out: none of the three files names it and the packaging build gets no fourth project.
      expect(await namedInPreparedFiles(project)).toEqual({ 'packages.json': linked, 'modules.cmake': linked, 'NitroUIAppOnLoad.cpp': linked })
      if (linked) expect(env.CONTRACT_LIBRARY).toBe(library!)
      else expect(Object.keys(env)).not.toContain('CONTRACT_LIBRARY')
      // A second pass changes nothing.
      expect(await leaveOutAndroidModules(config(project), contracts)).toEqual(contracts ? { leftOut: [], contractLibrary: library! } : { leftOut: [] })
    }, 60_000)
  }

  test('no contracts: the Android build gets the prepared files of a project without the contract library', async () => {
    const { project } = await preparedProject('contract files, nothing generated')
    const { project: without } = await preparedProject('contract files, nothing generated', false)
    await leaveOutAndroidModules(config(project), false)
    for (const name of ['modules.cmake', 'NitroUIAppOnLoad.cpp']) {
      expect(await read(join(config(project), name))).toBe(await read(join(config(without), name)))
    }
    expect(await preparedModules(project)).toEqual(await preparedModules(without))
    expect((await preparedModules(project)).map((module) => module.name)).toEqual(['NitroLinks'])
  }, 60_000)

  test('a project without the contract library: nothing to leave out, nothing linked, no fourth project', async () => {
    const { project } = await preparedProject('no contract file', false)
    const decision = await leaveOutAndroidModules(config(project), false)
    expect(decision).toEqual({ leftOut: [] })
    expect(Object.keys(invocationFor(project, decision.contractLibrary).env!)).not.toContain('CONTRACT_LIBRARY')
  }, 60_000)
})

test('contracts without a prepared contract module stop the run instead of packaging none of their code', () => {
  expect(() => androidModules([{ directory: '/nowhere/nitro-links' }], true)).toThrow(
    "The project has contracts, but nitro-ui prepare listed no Nitro module of nitro-ui-brownfield-contract: list it in the project's own dependencies and install",
  )
  expect(androidModules([{ directory: '/nowhere/nitro-links' }], false)).toEqual({ leftOut: [] })
})
