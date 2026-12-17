import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { packageCommand, type PackageSteps, planContracts } from '../../src/commands/package'
import { ContractError } from '../../src/contract-reader'
import { CONTRACTS_NOT_IN_BINARY_NOTICE } from '../../src/contracts/generator'
import type { Context } from '../../src/project'
import { contractsProject, SHOP_CONTRACT } from './fixture'

/*
 * `nuib package` on a project with contracts, up to the platform steps: the steps are stubs that record what they
 * were given and write a placeholder binary, so no native build runs. The real steps take nitro-ui prepare and every
 * build after the point these stubs stand for.
 */
const sizes = { binary: 1, frameworkObject: 1, frameworkCode: 1, facadeCode: 1, bytecode: 1, interface: 1 }
const iosOutput = { engine: 'e'.repeat(64), framework: 'f'.repeat(64), facade: 'a'.repeat(64), module: 'ShopReact', swiftPackage: 'ios/ShopReact', slices: { 'ios-arm64': sizes } }

function stubSteps(library: string, seen: { contracts?: Context['contracts']; generated: boolean }[]): PackageSteps {
  return {
    ios: (async (context: Context) => {
      seen.push({ contracts: context.contracts, generated: existsSync(join(library, 'generated/swift/facade/Shop.swift')) })
      const binary = join(context.out, 'ios/ShopReact/ShopReact.xcframework/ios-arm64/ShopReact.framework/ShopReact')
      await mkdir(join(binary, '..'), { recursive: true })
      await writeFile(binary, 'binary')
      return { output: iosOutput, reports: [], modules: [], toolchain: { xcode: 'Xcode 27.2', swift: '6.4' } }
    }) as never,
    android: (async () => {
      throw new Error('not packaged in these tests')
    }) as never,
  }
}

async function packageOnce(project: string, library: string) {
  const out = join(await mkdtemp(join(tmpdir(), 'nuib-contracts-out-')), 'out')
  const lines: string[] = []
  const seen: { contracts?: Context['contracts']; generated: boolean }[] = []
  const options = { project, out, cacheDir: join(out, '..', 'cache'), platform: 'ios' as const, iosSlices: ['device' as const], androidAbis: [], iosExportList: true, variant: 'release' as const }
  const result = await packageCommand(options, (line) => lines.push(line), { ...stubSteps(library, seen), system: 'darwin' } as PackageSteps).catch((error: unknown) => error)
  return { result, lines, seen, out }
}

describe('nuib package with contracts (platform steps stubbed)', () => {
  test('the generator runs before the platform steps; the manifest lists each contract and the generator; one notice line', async () => {
    const { project, library } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT })
    const { result, lines, seen, out } = await packageOnce(project, library!)
    if (result instanceof Error) throw result
    // The step saw the written code and the contract key.
    expect(seen).toHaveLength(1)
    expect(seen[0]!.generated).toBe(true)
    expect(seen[0]!.contracts!.key).toMatch(/^[0-9a-f]{64}$/)
    expect(seen[0]!.contracts!.engineExclusions).toEqual([join(library!, 'generated'), join(library!, 'nitrogen/generated')])
    expect(await readdir(join(project, 'src/contracts/generated'))).toEqual(['shop.contract.generated.ts'])

    const manifest = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8'))
    const generatorManifest = JSON.parse(await readFile(join(library!, 'generated/specs/nitro-ui-contract.manifest.json'), 'utf8'))
    expect(manifest.schema).toBe('nuib.manifest/6')
    expect(manifest.contract.channels).toEqual([{ name: 'Shop', hash: generatorManifest.contracts[0].hash }])
    const version = JSON.parse(await readFile(join(library!, 'package.json'), 'utf8')).version
    expect(manifest.toolchain.contractGenerator).toBe(`${version} (canonical form ${generatorManifest.version.canonicalForm}, emitter ${generatorManifest.version.emitter})`)

    expect(lines.filter((line) => line === CONTRACTS_NOT_IN_BINARY_NOTICE)).toHaveLength(1)
    expect(lines.filter((line) => line.includes('not part of the binary'))).toHaveLength(1)
    expect(lines).toContain(`nitro-ui-contract: wrote ${generatorManifest.files.length + 1} files`)
    expect(lines.some((line) => /^contracts: 1 \(Shop\) from src\/shop\.contract\.ts, nitro-ui-brownfield-contract \S+, key [0-9a-f]{16}$/.test(line))).toBe(true)
  }, 60_000)

  test('a second run with an edited contract gives another contract key to the steps and another hash in the manifest', async () => {
    const { project, library } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT })
    const first = await packageOnce(project, library!)
    await writeFile(join(project, 'src/shop.contract.ts'), SHOP_CONTRACT.replace('translate(key: string): string', 'translate(key: string, locale: string): string'))
    const second = await packageOnce(project, library!)
    expect(second.seen[0]!.contracts!.key).not.toBe(first.seen[0]!.contracts!.key)
    const hashes = await Promise.all([first.out, second.out].map(async (out) => JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8')).hashes.contract))
    expect(hashes[1]).not.toBe(hashes[0])
  }, 60_000)

  test('a name collision or a generator diagnostic stops the run before any step, with no manifest', async () => {
    const collision = await contractsProject(
      { 'src/shop.contract.ts': SHOP_CONTRACT },
      { surfaces: "import { registerSurface } from 'nitro-ui-brownfield'\nregisterSurface('Session', (props: { id: string }) => props)\n" },
    )
    const collided = await packageOnce(collision.project, collision.library!)
    expect(collided.result).toBeInstanceOf(ContractError)
    expect((collided.result as ContractError).problems).toEqual([
      'src/shop.contract.ts:4:13: contract type "Session": its name is also the type generated for surface "Session", and both are compiled into one binary: rename the type or the surface',
    ])
    expect(collided.seen).toEqual([])
    expect(existsSync(join(collided.out, 'manifest.json'))).toBe(false)

    const bad = await contractsProject({ 'src/bad.contract.ts': "import type { Contract } from 'nitro-ui-brownfield-contract'\nexport interface Bad extends Contract {\n  a(): string | null\n}\n" })
    const failed = await packageOnce(bad.project, bad.library!)
    expect(failed.result).toBeInstanceOf(ContractError)
    expect((failed.result as ContractError).problems[0]).toStartWith('src/bad.contract.ts:3:8: NULL_TYPE (rule 3): ')
    expect(failed.seen).toEqual([])
    expect((await readdir(join(bad.library!, 'generated'))).sort()).toEqual(['README.md', 'specs'])
  }, 60_000)

  test('a generated file edited by hand: the generator\'s refusal is the error, unchanged, before any step', async () => {
    const { project, library } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT })
    await packageOnce(project, library!)
    const facade = join(library!, 'generated/kotlin/facade/nitroui/brownfield/contract/Shop.kt')
    await writeFile(facade, `${await readFile(facade, 'utf8')}// mine\n`)
    await writeFile(join(project, 'src/shop.contract.ts'), SHOP_CONTRACT.replace('translate(key: string): string', 'translate(key: string): number'))
    const { result, seen } = await packageOnce(project, library!)
    expect((result as Error).message).toBe(
      'nitro-ui-contract: node_modules/nitro-ui-brownfield-contract/generated/kotlin/facade/nitroui/brownfield/contract/Shop.kt was changed since it was generated, and this run would overwrite it; delete it or move it away, then run again\n' +
        'nitro-ui-contract: 1 file would be lost; nothing written, nothing removed',
    )
    expect(seen).toEqual([])
  }, 60_000)

  test('the library without a contract file: nothing runs, one line says so, and the manifest has no contracts', async () => {
    const { project, library } = await contractsProject({})
    const { result, lines, seen, out } = await packageOnce(project, library!)
    if (result instanceof Error) throw result
    expect(lines.filter((line) => line.startsWith('contracts: '))).toEqual([expect.stringMatching(/^contracts: nitro-ui-brownfield-contract \S+ is installed and no file matches src\/\*\*\/\*\.contract\.ts: nothing to generate$/)])
    expect(seen[0]!.contracts).toBeUndefined()
    const manifest = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8'))
    expect(manifest.contract.channels).toEqual([])
    expect('contractGenerator' in manifest.toolchain).toBe(false)
    expect((await readdir(join(library!, 'generated'))).sort()).toEqual(['README.md', 'specs'])
  }, 60_000)

  test('contract files without the library: an error that names the package to install, before any step', async () => {
    const { project, library } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT }, { install: 'none' })
    const { result, seen } = await packageOnce(project, library ?? join(project, 'none'))
    expect((result as Error).message).toContain('add nitro-ui-brownfield-contract to the project\'s dependencies')
    expect(seen).toEqual([])
  }, 60_000)
})

describe('nuib package --plan with contracts', () => {
  test('reports whether the generated code is up to date with the generator\'s check mode, and writes nothing', async () => {
    const { project, library } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT })
    const lines: string[] = []
    const context = await planContracts(project, 'ShopReact', (line) => lines.push(line))
    expect(context!.key).toMatch(/^[0-9a-f]{64}$/)
    expect(lines.some((line) => line.startsWith('contracts: contracts are not up to date; nuib package generates them, --plan does not:\n  missing: '))).toBe(true)
    expect(lines.some((line) => line.startsWith('contracts: nuib package runs ') && line.includes(' generate src/shop.contract.ts --js '))).toBe(true)
    expect((await readdir(join(library!, 'generated'))).sort()).toEqual(['README.md', 'specs'])
    expect(existsSync(join(project, 'src/contracts'))).toBe(false)

    await packageOnce(project, library!)
    const after: string[] = []
    expect((await planContracts(project, 'ShopReact', (line) => after.push(line)))!.key).toBe(context!.key)
    expect(after).toContain('contracts: the generated code on disk is up to date')
  }, 60_000)

  test('a project without contracts: nothing is said and nothing is returned', async () => {
    const { project } = await contractsProject({}, { install: 'none' })
    const lines: string[] = []
    expect(await planContracts(project, 'ShopReact', (line) => lines.push(line))).toBeUndefined()
    expect(lines).toEqual([])
  }, 60_000)
})
