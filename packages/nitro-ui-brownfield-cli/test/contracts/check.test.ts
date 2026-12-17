import { describe, expect, test } from 'bun:test'
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { formatCheckReport } from '../../src/check/report'
import type { TypeCheck } from '../../src/check/types'
import { EXIT, runCheck } from '../../src/commands/check'
import { contractHash } from '../../src/contract'
import { generateContracts } from '../../src/contracts/generator'
import { readProjectContract } from '../../src/contracts/read'
import { MANIFEST_SCHEMA } from '../../src/manifest'
import { contractsProject, ORDERS_CONTRACT, SHOP_CONTRACT } from './fixture'

const ok = async (): Promise<TypeCheck> => ({ status: 'ok', command: ['tsc'], errors: [] })
const deps = { typeCheck: ok, sources: [], nitroUIVersion: '0.0.1-alpha.17' }

/** A previous manifest made from the project's whole contract (surfaces and channels), edited by `edit`. */
async function previousManifest(project: string, edit: (manifest: any) => void = () => {}) {
  const { contract } = await readProjectContract(project, 'ShopReact')
  const manifest: any = {
    schema: MANIFEST_SCHEMA,
    artifact: { name: 'ShopReact', version: '1.0.0', variant: 'release' },
    nitroUIVersion: '0.0.1-alpha.17',
    hashes: { contract: contractHash(contract), android: { engine: 'e1', framework: 'f1', facade: 'a1' } },
    contract,
    nativeModules: [],
    platforms: { android: { minSdk: 26, coordinate: 'dev.example:shop-react:1.0.0', package: 'dev.example.shopreact', repository: 'android/maven', aar: 1000, facadeClasses: 1, abis: {} } },
    toolchain: {},
  }
  edit(manifest)
  const path = join(project, '..', `previous-${Math.random().toString(36).slice(2)}.json`)
  await writeFile(path, JSON.stringify(manifest))
  return path
}

/** Every file under `directory` with its modification time: what a command that writes nothing leaves as it was. */
async function snapshot(directory: string): Promise<Record<string, number>> {
  const files: Record<string, number> = {}
  for (const entry of await readdir(directory, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    files[relative(directory, path)] = (await stat(path)).mtimeMs
  }
  return files
}

async function withVersion(project: string, version: string) {
  const json = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'))
  json.brownfield.version = version
  await writeFile(join(project, 'package.json'), JSON.stringify(json))
}

describe('nuib check with contracts', () => {
  test('generated code not up to date (a fresh checkout): one notice line, not a finding; the check passes and nothing is written', async () => {
    const { project, library } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT })
    const before = { project: await snapshot(join(project, 'src')), library: await snapshot(library!) }
    const notices: string[] = []
    const report = await runCheck({ project, json: false }, { ...deps, notice: (line) => notices.push(line) })
    expect(report.contract.status).toBe('ok')
    expect(report.contract.errors).toEqual([])
    expect(report.failures).toEqual([])
    expect(report.exitCode).toBe(0)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toStartWith('nuib check: contracts are not up to date: the generated code on disk is not what the contract files give (missing: ')
    expect(notices[0]).toEndWith('. nuib package writes it; nuib check writes nothing')
    // Not part of the report: the text report and the JSON document are the same as with up-to-date code.
    expect(formatCheckReport(report)).not.toContain('contracts are not up to date')
    expect(JSON.stringify(report)).not.toContain('not up to date')
    // The hashes, the diff and the version come from the contract files themselves.
    expect(report.diff.changes.map((change) => change.kind)).toEqual(['surface-added', 'contract-added'])
    expect({ project: await snapshot(join(project, 'src')), library: await snapshot(library!) }).toEqual(before)
  }, 60_000)

  test('contract files without the library: a failed contract check in the report and its JSON, naming the package to install', async () => {
    const { project } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT }, { install: 'none' })
    const report = await runCheck({ project, json: true }, deps)
    expect(report.contract.status).toBe('failed')
    expect(report.failures).toContain('contract')
    expect(report.contract.errors).toEqual([
      expect.objectContaining({ message: `The project has contract files (src/shop.contract.ts) but nitro-ui-brownfield-contract is not installed in ${project}: add nitro-ui-brownfield-contract to the project's dependencies and run bun install.` }),
    ])
    expect(JSON.parse(JSON.stringify(report)).schema).toBe(report.schema)
  }, 60_000)

  test('up to date: ok; a changed contract is breaking (major), an added one additive, in text and --json', async () => {
    const { project } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT })
    const previous = await previousManifest(project)
    await writeFile(join(project, 'src/shop.contract.ts'), SHOP_CONTRACT.replace('translate(key: string): string', 'translate(key: string): number'))
    await writeFile(join(project, 'src/orders.contract.ts'), ORDERS_CONTRACT)
    const { contracts } = await readProjectContract(project, 'ShopReact')
    await generateContracts(project, contracts!)

    const report = await runCheck({ project, json: true, against: previous }, deps)
    expect(report.contract).toMatchObject({ status: 'ok', errors: [] })
    expect(report.diff.level).toBe('major')
    const json = JSON.parse(JSON.stringify(report))
    expect(json.diff.changes.map(({ kind, impact, surface, path }: any) => ({ kind, impact, surface, path }))).toEqual([
      { kind: 'contract-added', impact: 'additive', surface: null, path: null },
      { kind: 'contract-changed', impact: 'breaking', surface: null, path: null },
    ])
    expect(report.version).toMatchObject({ status: 'failed', proposed: '2.0.0' })
    expect(report.exitCode).toBe(EXIT.version)
    const text = formatCheckReport(report)
    expect(text).toContain('new contract "Orders": a new type is available')
    expect(text).toContain('contract "Shop" changed (hash ')

    await withVersion(project, '2.0.0')
    expect((await runCheck({ project, json: false, against: previous }, deps)).exitCode).toBe(EXIT.ok)
  }, 60_000)

  test('a removed contract is breaking; only an added one proposes the minor', async () => {
    const { project } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT })
    const { contracts } = await readProjectContract(project, 'ShopReact')
    await generateContracts(project, contracts!)
    const withOrders = await previousManifest(project, (manifest) => manifest.contract.channels.unshift({ name: 'Orders', hash: 'a'.repeat(64) }))
    const removed = await runCheck({ project, json: false, against: withOrders }, deps)
    expect(removed.diff.changes.map((change) => [change.kind, change.impact])).toEqual([['contract-removed', 'breaking']])
    expect(removed.diff.level).toBe('major')

    const withoutShop = await previousManifest(project, (manifest) => (manifest.contract.channels = []))
    await withVersion(project, '1.1.0')
    const added = await runCheck({ project, json: false, against: withoutShop }, deps)
    expect(added.diff.level).toBe('minor')
    expect(added.version).toMatchObject({ status: 'ok', proposed: '1.1.0' })
  }, 60_000)
})
