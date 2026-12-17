import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ContractError } from '../../src/contract-reader'
import {
  CONTRACT_JS_DIRECTORY,
  contractEngineExclusions,
  contractFiles,
  discoverContracts,
  generateContracts,
  type ProjectContracts,
  readProjectContracts,
  staleContractOutput,
} from '../../src/contracts/generator'
import { contractsProject, ORDERS_CONTRACT, SHOP_CONTRACT } from './fixture'

async function read(project: string): Promise<ProjectContracts> {
  const found = discoverContracts(project)
  if (found.state !== 'contracts') throw new Error(`expected contracts, found ${found.state}`)
  return readProjectContracts(project, found.library, found.files)
}

describe('discovery: the library resolves from the project and src has *.contract.ts files', () => {
  test('neither: the project has no contracts and nothing is said', async () => {
    const { project } = await contractsProject({}, { install: 'none' })
    expect(discoverContracts(project)).toEqual({ state: 'none' })
  })

  test('the library without a contract file: nothing runs, one line says so', async () => {
    const { project } = await contractsProject({})
    const found = discoverContracts(project)
    expect(found.state).toBe('no-files')
    expect(found.state === 'no-files' && found.line).toMatch(/^contracts: nitro-ui-brownfield-contract \d+\.\d+\.\d+\S* is installed and no file matches src\/\*\*\/\*\.contract\.ts: nothing to generate$/)
  })

  test('contract files without the library: an error that names the package to install', async () => {
    const { project } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT }, { install: 'none' })
    expect(() => discoverContracts(project)).toThrow(
      `The project has contract files (src/shop.contract.ts) but nitro-ui-brownfield-contract is not installed in ${project}: add nitro-ui-brownfield-contract to the project's dependencies and run bun install.`,
    )
  })

  test('contract files with the library resolvable but not declared: an error that says to declare it', async () => {
    const { project } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT }, { install: 'undeclared' })
    expect(() => discoverContracts(project)).toThrow(
      `The project has contract files (src/shop.contract.ts) but nitro-ui-brownfield-contract is not declared in ${join(project, 'package.json')}: declare it in the project's dependencies and run bun install.`,
    )
  })

  test('the library resolvable but not declared, without a contract file: the project has no contracts and nothing is said', async () => {
    const { project } = await contractsProject({}, { install: 'undeclared' })
    expect(discoverContracts(project)).toEqual({ state: 'none' })
  })

  test('declared as nitro-ui prepare reads it: dependencies and optionalDependencies count, devDependencies does not', async () => {
    const { project } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT }, { install: 'undeclared' })
    const manifest = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'))
    for (const [field, declared] of [['optionalDependencies', true], ['devDependencies', false], ['dependencies', true]] as const) {
      await writeFile(join(project, 'package.json'), JSON.stringify({ ...manifest, [field]: { 'nitro-ui-brownfield-contract': '0.1.1' } }))
      if (declared) expect(discoverContracts(project).state).toBe('contracts')
      else expect(() => discoverContracts(project)).toThrow('is not declared in')
    }
  })

  test('files anywhere under src, sorted; node_modules and dot directories are not searched', async () => {
    const { project } = await contractsProject({
      'src/shop.contract.ts': SHOP_CONTRACT,
      'src/features/orders/orders.contract.ts': ORDERS_CONTRACT,
      'src/.cache/old.contract.ts': ORDERS_CONTRACT,
      'src/node_modules/x/a.contract.ts': ORDERS_CONTRACT,
      'contracts/outside.contract.ts': ORDERS_CONTRACT,
      'src/contract.ts': 'export {}\n',
    })
    expect(contractFiles(project)).toEqual(['src/features/orders/orders.contract.ts', 'src/shop.contract.ts'])
  })
})

describe('reading the contracts with the installed generator (nothing is written)', () => {
  test('one entry per contract sorted by name, the generator versions, the declared type names and a key', async () => {
    const { project, library } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT, 'src/a/orders.contract.ts': ORDERS_CONTRACT })
    const contracts = await read(project)
    expect(contracts.channels.map((channel) => channel.name)).toEqual(['Orders', 'Shop'])
    for (const channel of contracts.channels) expect(channel.hash).toMatch(/^[0-9a-f]{64}$/)
    const version = JSON.parse(await readFile(join(library!, 'package.json'), 'utf8')).version
    expect(contracts.toolchain).toMatch(new RegExp(`^${version.replaceAll('.', '\\.')} \\(canonical form \\d+, emitter \\d+\\)$`))
    expect(contracts.key).toMatch(/^[0-9a-f]{64}$/)
    expect(contracts.types).toEqual([
      { name: 'Orders', kind: 'contract', file: 'src/a/orders.contract.ts', line: 3, column: 18 },
      { name: 'Shop', kind: 'contract', file: 'src/shop.contract.ts', line: 6, column: 18 },
      { name: 'Order', kind: 'type', file: 'src/shop.contract.ts', line: 3, column: 13 },
      { name: 'Session', kind: 'type', file: 'src/shop.contract.ts', line: 4, column: 13 },
      ...['OrdersConsumer', 'OrdersFunctions', 'OrdersProvider'].map((name) => ({ name, kind: 'generated' as const, generatedFor: 'Orders', file: 'src/a/orders.contract.ts', line: 3, column: 18 })),
      ...['ShopConsumer', 'ShopFunctions', 'ShopProvider'].map((name) => ({ name, kind: 'generated' as const, generatedFor: 'Shop', file: 'src/shop.contract.ts', line: 6, column: 18 })),
    ])
    expect(contracts.roots).toEqual({
      js: join(project, 'src/contracts/generated'),
      specs: join(project, 'node_modules/nitro-ui-brownfield-contract/generated/specs'),
      swift: join(project, 'node_modules/nitro-ui-brownfield-contract/generated/swift'),
      kotlin: join(project, 'node_modules/nitro-ui-brownfield-contract/generated/kotlin'),
    })
    expect(CONTRACT_JS_DIRECTORY).toBe('src/contracts/generated')
    // Reading wrote nothing: the library still holds only what it ships.
    expect((await readdir(join(library!, 'generated'))).sort()).toEqual(['README.md', 'specs'])
    expect(await readdir(join(library!, 'generated/specs'))).toEqual(['Contracts.nitro.ts'])
    expect(existsSync(join(project, 'src/contracts'))).toBe(false)
  }, 60_000)

  test('the key: the same for the same contracts wherever the project is; another one after a contract edit or for another library version', async () => {
    const first = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT })
    const second = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT })
    const key = (await read(first.project)).key
    expect((await read(second.project)).key).toBe(key)
    // A comment is not part of a contract: the generated code is the same, and so is the key.
    await writeFile(join(second.project, 'src/shop.contract.ts'), `// a note\n${SHOP_CONTRACT}`)
    const commented = await read(second.project)
    expect(commented.channels).toEqual((await read(first.project)).channels)
    await writeFile(join(first.project, 'src/shop.contract.ts'), SHOP_CONTRACT.replace('translate(key: string): string', 'translate(key: string): number'))
    expect((await read(first.project)).key).not.toBe(key)
    const manifest = JSON.parse(await readFile(join(second.library!, 'package.json'), 'utf8'))
    await writeFile(join(second.project, 'src/shop.contract.ts'), SHOP_CONTRACT)
    await writeFile(join(second.library!, 'package.json'), JSON.stringify({ ...manifest, version: '9.9.9' }))
    const other = await read(second.project)
    expect(other.key).not.toBe(key)
    expect(other.toolchain).toStartWith('9.9.9 (canonical form ')
  }, 60_000)

  test('a diagnostic stops with the generator\'s own line: file, line, column, code, rule number and rule text', async () => {
    const { project, library } = await contractsProject({ 'src/bad.contract.ts': "import type { Contract } from 'nitro-ui-brownfield-contract'\nexport interface Bad extends Contract {\n  a(): string | null\n}\n" })
    const error = (await read(project).catch((caught) => caught)) as ContractError
    expect(error).toBeInstanceOf(ContractError)
    expect(error.problems).toHaveLength(1)
    expect(error.problems[0]).toMatch(/^src\/bad\.contract\.ts:3:\d+: NULL_TYPE \(rule 3\): `null` is not a type of the contract language, alone or in a union\. contract "Bad", member "a": /)
    expect(error.located[0]).toMatchObject({ file: 'src/bad.contract.ts', line: 3 })
    expect((await readdir(join(library!, 'generated'))).sort()).toEqual(['README.md', 'specs'])
  }, 60_000)
})

describe('generating: the library\'s own command writes, and its rules about what may be overwritten are its own', () => {
  test('specs, Swift and Kotlin go into the installed library, the TypeScript half into src/contracts/generated; a second run writes nothing', async () => {
    const { project, library } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT })
    const contracts = await read(project)
    expect(await staleContractOutput(project, contracts)).not.toEqual([])
    expect(await generateContracts(project, contracts)).toEqual([`nitro-ui-contract: wrote ${contracts.outputs} files`])
    expect((await readdir(join(library!, 'generated/specs'))).sort()).toEqual(['Contracts.nitro.ts', 'Shop.nitro.ts', 'nitro-ui-contract.manifest.json'])
    expect(await readdir(join(library!, 'generated/swift/facade'))).toEqual(['Shop.swift'])
    expect(await readdir(join(library!, 'generated/kotlin/facade/nitroui/brownfield/contract'))).toEqual(['Shop.kt'])
    expect(await readdir(join(project, 'src/contracts/generated'))).toEqual(['shop.contract.generated.ts'])
    // The placeholder spec the package ships is replaced by the real registry; the README it ships stays.
    expect(await readFile(join(library!, 'generated/specs/Contracts.nitro.ts'), 'utf8')).toContain('consumeShop')
    expect(existsSync(join(library!, 'generated/README.md'))).toBe(true)
    // What was written is what the key and the manifest entries were computed from, in memory.
    const written = JSON.parse(await readFile(join(library!, 'generated/specs/nitro-ui-contract.manifest.json'), 'utf8'))
    expect(written.contracts.map(({ name, hash }: { name: string; hash: string }) => ({ name, hash }))).toEqual(contracts.channels)
    expect(await staleContractOutput(project, contracts)).toEqual([])
    expect(await generateContracts(project, contracts)).toEqual([`nitro-ui-contract: ${contracts.outputs} files up to date, nothing written`])
  }, 60_000)

  test('the TypeScript half imports the specs generated into the installed library, so it is not committed: a fresh checkout generates first', async () => {
    const { project } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT })
    await generateContracts(project, await read(project))
    const text = await readFile(join(project, 'src/contracts/generated/shop.contract.generated.ts'), 'utf8')
    // Committing src/contracts/generated alone would not type-check: what it imports is written into node_modules.
    expect(text).toContain("from '../../../node_modules/nitro-ui-brownfield-contract/generated/specs/Shop.nitro'")
    expect(text).not.toContain(project)
  }, 60_000)

  test('a linked library (a workspace package): the code is written into the package the link points at, and what it ships is kept', async () => {
    const { project, library } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT }, { install: 'linked' })
    const contracts = await read(project)
    expect(contracts.library.directory).toBe(join(project, 'node_modules/nitro-ui-brownfield-contract'))
    expect(contracts.library.real).toBe(await realpath(library!))
    expect(contracts.library.real).not.toBe(contracts.library.directory)
    // The generated code names the library through node_modules, not through where the link leads.
    expect(contracts.roots.specs).toBe(join(project, 'node_modules/nitro-ui-brownfield-contract/generated/specs'))
    expect(contractEngineExclusions(contracts.library)).toEqual([join(contracts.library.real, 'generated'), join(contracts.library.real, 'nitrogen/generated')])
    const before = await readFile(join(library!, 'generated/README.md'), 'utf8')
    await generateContracts(project, contracts)
    expect((await readdir(join(library!, 'generated'))).sort()).toEqual(['README.md', 'kotlin', 'specs', 'swift'])
    expect(await readFile(join(library!, 'generated/README.md'), 'utf8')).toBe(before)
    expect(await readFile(join(library!, 'generated/specs/Contracts.nitro.ts'), 'utf8')).toContain('consumeShop')
    // A linked install and a copied one give the same key: where the library lives is not part of it.
    const installed = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT })
    expect((await read(installed.project)).key).toBe(contracts.key)
    // A contract removed later: its files go, because the generator's manifest lists them; the shipped README stays.
    await writeFile(join(project, 'src/orders.contract.ts'), ORDERS_CONTRACT)
    await rm(join(project, 'src/shop.contract.ts'))
    await generateContracts(project, await read(project))
    expect(await readdir(join(library!, 'generated/swift/facade'))).toEqual(['Orders.swift'])
    expect(existsSync(join(library!, 'generated/README.md'))).toBe(true)
  }, 60_000)

  test('a generated file edited by hand: the generator refuses, and its message is the error, unchanged; nothing is written', async () => {
    const { project, library } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT })
    await generateContracts(project, await read(project))
    const facade = join(library!, 'generated/swift/facade/Shop.swift')
    await writeFile(facade, `${await readFile(facade, 'utf8')}\n// my change\n`)
    await writeFile(join(project, 'src/shop.contract.ts'), SHOP_CONTRACT.replace('translate(key: string): string', 'translate(key: string): number'))
    const edited = await read(project)
    const error = (await generateContracts(project, edited).catch((caught) => caught)) as Error
    expect(error.message).toBe(
      'nitro-ui-contract: node_modules/nitro-ui-brownfield-contract/generated/swift/facade/Shop.swift was changed since it was generated, and this run would overwrite it; delete it or move it away, then run again\n' +
        'nitro-ui-contract: 1 file would be lost; nothing written, nothing removed',
    )
    expect(await readFile(facade, 'utf8')).toEndWith('// my change\n')
    expect(await staleContractOutput(project, edited)).toContain('stale: node_modules/nitro-ui-brownfield-contract/generated/swift/facade/Shop.swift')
  }, 60_000)

  test('a library without its built generator says what is missing', async () => {
    const { project, library } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT })
    await rm(join(library!, 'dist'), { recursive: true })
    await mkdir(join(library!, 'dist'))
    await expect(read(project)).rejects.toThrow(/The installed nitro-ui-brownfield-contract \(version \S+, .*\) has no generator entry \(\.\/generator in its package\.json exports\)/)
  }, 60_000)
})
