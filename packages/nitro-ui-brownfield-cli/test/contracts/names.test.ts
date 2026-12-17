import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CONTRACT_SCHEMA, type Contract } from '../../src/contract'
import { ContractError, readContract } from '../../src/contract-reader'
import { type ContractTypeName } from '../../src/contracts/generator'
import { barrierPatterns, barrierWord, crossCheckNames, FACADE_BARRIER_SCRIPT, parseBarrierPatterns } from '../../src/contracts/names'
import { readProjectContract } from '../../src/contracts/read'
import { BASE_API_TYPES, CONTRACT_API_TYPES, reservedTypeName } from '../../src/names'
import { contractsProject, SHOP_CONTRACT } from './fixture'

const packages = join(import.meta.dir, '../../..')
const contractLibrary = join(packages, 'nitro-ui-brownfield-contract')
const baseLibrary = join(packages, 'nitro-ui-brownfield')

async function sourcesUnder(directory: string, extension: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true })
  return entries.filter((entry) => entry.isFile() && entry.name.endsWith(extension)).map((entry) => join(entry.parentPath, entry.name))
}

describe('the contract library\'s public type names are reserved for surfaces', () => {
  test('CONTRACT_API_TYPES is exactly the top-level public Swift and Kotlin types of the library', async () => {
    const declared = new Set<string>()
    for (const file of await sourcesUnder(join(contractLibrary, 'ios/Sources'), '.swift')) {
      for (const match of (await readFile(file, 'utf8')).matchAll(/^(?:@\w+ )*(?:public|open) (?:final )?(?:class|struct|enum|protocol|typealias|actor) (\w+)/gm)) declared.add(match[1]!)
    }
    // Kotlin: a top-level declaration without `internal` or `private` is public.
    const kotlinRoots = ['android/src/main', 'android/library/src/main', 'android/nitro/src/main'].map((path) => join(contractLibrary, path)).filter((path) => existsSync(path))
    for (const root of kotlinRoots) {
      for (const file of await sourcesUnder(root, '.kt')) {
        for (const match of (await readFile(file, 'utf8')).matchAll(/^(?:public )?(?:sealed |data |enum |abstract |open |fun )*(?:class|interface|object|typealias) (\w+)/gm)) declared.add(match[1]!)
      }
    }
    expect([...declared].sort()).toEqual([...CONTRACT_API_TYPES].sort())
  })

  test('a list of its own: no name is in both it and BASE_API_TYPES', () => {
    expect(CONTRACT_API_TYPES.filter((name) => BASE_API_TYPES.includes(name))).toEqual([])
  })

  test('a surface whose type would take one is refused, whether the project has contracts or not', async () => {
    expect(reservedTypeName('Provision')).toBe('the name is taken by the contract library (nitro-ui-brownfield-contract)')
    expect(reservedTypeName('ContractException', 'ShopReact')).toBe('the name is taken by the contract library (nitro-ui-brownfield-contract)')
    const { project } = await contractsProject({}, { install: 'none', surfaces: "import { registerSurface } from 'nitro-ui-brownfield'\nregisterSurface('provision', (props: { a: string }) => props)\n" })
    const error = (await readContract(project, 'ShopReact').catch((caught) => caught)) as ContractError
    expect(error).toBeInstanceOf(ContractError)
    expect(error.problems.join('\n')).toContain('the name is taken by the contract library (nitro-ui-brownfield-contract)')
  }, 60_000)
})

describe('the words the iOS facade barrier refuses come from the barrier script itself', () => {
  test('both patterns are read from the installed script and refuse what the script refuses', async () => {
    const patterns = barrierPatterns(baseLibrary)
    const script = await readFile(join(baseLibrary, FACADE_BARRIER_SCRIPT), 'utf8')
    // The same expressions, character for character: a change of the script changes this check with it.
    expect(patterns.spec.source).toBe(/^SPEC_PATTERN='([^']*)'$/m.exec(script)![1]!)
    expect(patterns.type.source).toBe(/^TYPE_PATTERN='([^']*)'$/m.exec(script)![1]!)
    expect(barrierWord('Engine', patterns)).toBe('Engine')
    expect(barrierWord('HybridObject', patterns)).toBe('HybridObject')
    expect(barrierWord('MyNitroUIBridge', patterns)).toBe('NitroUI')
    expect(barrierWord('EngineState', patterns)).toBeUndefined()
    expect(barrierWord('Shop', patterns)).toBeUndefined()
  })

  test('a script without one of the patterns is an error that names the file and the variable', () => {
    expect(() => parseBarrierPatterns("SPEC_PATTERN='a|b'\n", '/x/check-facade-interface.sh')).toThrow("/x/check-facade-interface.sh assigns no TYPE_PATTERN='…'")
  })
})

describe('the name cross-check of a contract set', () => {
  const barrier = barrierPatterns(baseLibrary)
  const surfaces: Contract = {
    schema: CONTRACT_SCHEMA,
    surfaces: [{ name: 'Cart', props: [{ name: 'address', optional: true, type: { kind: 'object', name: 'Address', properties: [{ name: 'city', optional: false, type: { kind: 'string' } }] } }] }],
    channels: [],
  }
  const at = (name: string, kind: ContractTypeName['kind'] = 'contract'): ContractTypeName => ({ name, kind, file: 'src/shop.contract.ts', line: 3, column: 18 })
  const check = (...types: ContractTypeName[]) => crossCheckNames({ types, surfaces, artifact: 'ShopReact', barrier })

  test('no collision: nothing to report', () => {
    expect(check(at('Shop'), at('Order', 'type'))).toEqual([])
  })

  test('each source: a surface, a props type of a surface, the entry type, the base API, a barrier word', () => {
    expect(check(at('Cart'), at('Address', 'type'), at('ShopReact'), at('SurfaceState', 'type'), at('Engine'), at('NitroUIOrders')).map((problem) => problem.text)).toEqual([
      'contract "Cart": its name is also the type generated for surface "Cart", and both are compiled into one binary: rename the contract or the surface',
      'contract type "Address": its name is also the type generated for the props type Address of surface "Cart", and both are compiled into one binary: rename the type or the surface\'s type',
      'contract "ShopReact": its name is the entry type (brownfield.name "ShopReact"): rename the contract or change brownfield.name',
      'contract type "SurfaceState": its name is the base API type SurfaceState: rename the type',
      'contract "Engine": its name is "Engine", which the iOS facade barrier (scripts/check-facade-interface.sh) refuses in a public interface: rename the contract',
      'contract "NitroUIOrders": its name contains "NitroUI", which the iOS facade barrier (scripts/check-facade-interface.sh) refuses in a public interface: rename the contract',
    ])
  })

  test('a name a contract generates (its provider, consumer and functions types) is checked too, and the advice is to rename the contract', () => {
    const generated = (name: string, contract: string): ContractTypeName => ({ ...at(name, 'generated'), generatedFor: contract })
    expect(check(generated('CartConsumer', 'Cart'), generated('ShopReactProvider', 'ShopReact'), generated('EngineFunctions', 'Engine'), generated('ShopProvider', 'Shop')).map((problem) => problem.text)).toEqual([])
    const withSurface = crossCheckNames({ types: [generated('CartProvider', 'Cart')], surfaces: { ...surfaces, surfaces: [...surfaces.surfaces, { name: 'CartProvider', props: [] }] }, artifact: 'ShopReact', barrier })
    expect(withSurface.map((problem) => problem.text)).toEqual([
      'type "CartProvider" that contract "Cart" generates: its name is also the type generated for surface "CartProvider", and both are compiled into one binary: rename the contract or the surface',
    ])
    expect(crossCheckNames({ types: [generated('ShopProvider', 'Shop'), generated('NitroUIShopConsumer', 'NitroUIShop')], surfaces, artifact: 'ShopProvider', barrier }).map((problem) => problem.text)).toEqual([
      'type "ShopProvider" that contract "Shop" generates: its name is the entry type (brownfield.name "ShopProvider"): rename the contract or change brownfield.name',
      'type "NitroUIShopConsumer" that contract "NitroUIShop" generates: its name contains "NitroUI", which the iOS facade barrier (scripts/check-facade-interface.sh) refuses in a public interface: rename the contract',
    ])
  })

  test('each problem is located at the contract or type', () => {
    expect(check(at('Cart'))).toEqual([{ file: 'src/shop.contract.ts', line: 3, column: 18, message: expect.any(String), text: expect.stringContaining('contract "Cart"') }])
  })
})

describe('the cross-check runs on the project before anything is written or built', () => {
  test('a contract named like the entry type: refused before the generated code is written', async () => {
    const { project, library } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT.replaceAll('Shop', 'ShopReact') })
    let wrote = false
    const error = (await readProjectContract(project, 'ShopReact', async () => {
      wrote = true
    }).catch((caught) => caught)) as ContractError
    expect(error).toBeInstanceOf(ContractError)
    expect(error.problems).toEqual(['src/shop.contract.ts:6:18: contract "ShopReact": its name is the entry type (brownfield.name "ShopReact"): rename the contract or change brownfield.name'])
    expect(wrote).toBe(false)
    expect((await readdir(join(library!, 'generated'))).sort()).toEqual(['README.md', 'specs'])
  }, 60_000)

  test('a surface that takes a contract type\'s name: refused, naming both', async () => {
    const { project } = await contractsProject(
      { 'src/shop.contract.ts': SHOP_CONTRACT },
      { surfaces: "import { registerSurface } from 'nitro-ui-brownfield'\nregisterSurface('Order', (props: { id: string }) => props)\n" },
    )
    const error = (await readProjectContract(project, 'ShopReact').catch((caught) => caught)) as ContractError
    expect(error).toBeInstanceOf(ContractError)
    expect(error.problems).toEqual([
      'src/shop.contract.ts:3:13: contract type "Order": its name is also the type generated for surface "Order", and both are compiled into one binary: rename the type or the surface',
    ])
  }, 60_000)

  test('a project without collisions: the contract has one channels entry per contract', async () => {
    const { project } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT })
    const { contract, contracts } = await readProjectContract(project, 'ShopReact')
    expect(contract.surfaces.map((surface) => surface.name)).toEqual(['Profile'])
    expect(contract.channels).toEqual(contracts!.channels)
    expect(contract.channels.map((channel) => channel.name)).toEqual(['Shop'])
  }, 60_000)
})
