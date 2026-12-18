import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, readlink, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { discoverContracts, generateContracts, readProjectContracts } from '../src/contracts/generator'
import { stageContractFacade } from '../src/ios'
import { CONTRACT_FACADE_DIRECTORY } from '../src/platform/contract-module'
import { contractsProject, ORDERS_CONTRACT } from './contracts/fixture'
import { xcodeTool } from './swift-typecheck'

// A project with one contract: the contract library's app-facing Swift staged into the facade target as nuib package
// stages it, then that target compiled as the binary manifest compiles it, to the interface the XCFramework publishes.

const library = resolve(import.meta.dir, '../../nitro-ui-brownfield')

/** The contract library installed in a project with the Orders contract, its code generated. */
async function generatedLibrary(): Promise<string> {
  const { project, library: installed } = await contractsProject({ 'src/orders.contract.ts': ORDERS_CONTRACT })
  const discovery = discoverContracts(project)
  if (discovery.state !== 'contracts') throw new Error(`expected contracts, got ${discovery.state}`)
  await generateContracts(project, await readProjectContracts(project, discovery.library, discovery.files))
  return installed!
}

/** A staging package with the manifest's place taken by an empty file and the library's facade sources. */
async function stagingPackage(): Promise<string> {
  const pkg = join(await mkdtemp(join(tmpdir(), 'nuib-contract-facade-')), 'pkg')
  await mkdir(join(pkg, 'facade'), { recursive: true })
  await writeFile(join(pkg, 'Package.swift'), '')
  const past = new Date(Date.now() - 60_000)
  await utimes(join(pkg, 'Package.swift'), past, past)
  return pkg
}

describe('the contract library in the facade target', () => {
  test('its runtime, binding and generated contract code are linked into facade/contract/, each name prefixed by its folder', async () => {
    const installed = await generatedLibrary()
    const pkg = await stagingPackage()
    const folder = join(pkg, 'facade', CONTRACT_FACADE_DIRECTORY)
    const manifestTime = async () => (await stat(join(pkg, 'Package.swift'))).mtimeMs

    const before = await manifestTime()
    const first = await stageContractFacade(pkg, installed)
    const names = (await readdir(folder)).sort()
    expect(first.changed).toBe(true)
    expect(first.links).toBe(names.length)
    expect(names).toContain('Contract+Orders.swift')
    expect(names).toContain('ContractRuntime+Contracts.swift')
    expect(names).toContain('ContractBase+BaseBinding.swift')
    expect(names.every((name) => /^(ContractRuntime|ContractBase|Contract)\+\w+\.swift$/.test(name))).toBe(true)
    expect(await readlink(join(folder, 'Contract+Orders.swift'))).toBe(join(installed, 'generated/swift/facade/Orders.swift'))
    // The generated files are new to this staging package: the manifest is read again.
    expect(await manifestTime()).toBeGreaterThan(before)

    // Nothing changed: the links and the manifest's time stay.
    const unchanged = await manifestTime()
    expect(await stageContractFacade(pkg, installed)).toEqual({ links: names.length, changed: false })
    expect(await manifestTime()).toBe(unchanged)

    // A contract added and one removed, as a regenerated contract set leaves the library.
    await writeFile(join(installed, 'generated/swift/facade/Shop.swift'), '// a second contract\n')
    await rm(join(installed, 'generated/swift/facade/Orders.swift'))
    const past = new Date(Date.now() - 60_000)
    await utimes(join(pkg, 'Package.swift'), past, past)
    const third = await stageContractFacade(pkg, installed)
    expect(third.changed).toBe(true)
    expect(await readdir(folder)).toContain('Contract+Shop.swift')
    expect(await readdir(folder)).not.toContain('Contract+Orders.swift')
    expect(await manifestTime()).toBeGreaterThan(past.getTime())

    // A project without contracts: the folder goes.
    expect(await stageContractFacade(pkg, undefined)).toEqual({ links: 0, changed: false })
    expect(existsSync(folder)).toBe(false)
  }, 120_000)

  // In the binary the facade is the base's own module, so `canImport(NitroBrownfield)` is false there: without a
  // condition of its own the runtime would have no binder, and every entry would fail as "not bound" on a device.
  test('the facade target compiles the binder that binds the runtime to the base at the first entry', async () => {
    const manifest = await readFile(join(library, 'scripts/ios/binary-package.swift'), 'utf8')
    const facadeTarget = manifest.slice(manifest.indexOf('name: facade,\n      path: "facade"'))
    const settings = facadeTarget.slice(0, facadeTarget.indexOf('\n    ),'))
    const defines = [...settings.matchAll(/\.define\("(\w+)"\)/g)].map((match) => match[1]!)
    const signals = await readFile(resolve(import.meta.dir, '../../nitro-ui-brownfield-contract/ios/Sources/NitroBrownfieldContract/BaseSignals.swift'), 'utf8')
    const binder = signals.slice(signals.indexOf('static var platformBinder'))
    const condition = /#if ([^\n]+)/.exec(binder)![1]!.split('||').map((part) => part.trim())
    expect(condition).toContain('canImport(NitroBrownfield)')
    expect(defines.some((define) => condition.includes(define))).toBe(true)
  })

  const swiftc = xcodeTool('swiftc')
  test.skipIf(!swiftc)(
    `compiled as the facade target, its interface passes the leak barrier, names the contract API, and a Swift 6 app uses it${swiftc ? '' : ' (skipped: it needs macOS with Xcode)'}`,
    async () => {
      const installed = await generatedLibrary()
      const pkg = await stagingPackage()
      await stageContractFacade(pkg, installed)
      const sources = [
        ...(await readdir(join(library, 'facade'))).filter((name) => name.endsWith('.swift')).map((name) => join(library, 'facade', name)),
        ...(await readdir(join(pkg, 'facade', CONTRACT_FACADE_DIRECTORY))).map((name) => join(pkg, 'facade', CONTRACT_FACADE_DIRECTORY, name)),
      ]
      const modules = join(pkg, 'modules')
      const triple = 'arm64-apple-ios16.0-simulator'
      const interfaceFile = join(modules, 'ShopReact.swiftmodule', 'arm64-apple-ios-simulator.swiftinterface')
      await mkdir(join(modules, 'ShopReact.swiftmodule'), { recursive: true })
      // The facade target's flags (scripts/ios/binary-package.swift).
      const flags = ['-swift-version', '5', '-strict-concurrency=minimal', '-enable-upcoming-feature', 'InternalImportsByDefault', '-enable-library-evolution', '-package-name', 'nuib', '-D', 'NITRO_BROWNFIELD_BINARY_FACADE']
      const emit = Bun.spawnSync(
        ['xcrun', '-sdk', 'iphonesimulator', 'swiftc', '-emit-module', '-parse-as-library', '-module-name', 'ShopReact', '-target', triple, ...flags, '-emit-module-path', join(pkg, 'ShopReact.swiftmodule'), '-emit-module-interface-path', interfaceFile, ...sources],
        { stdout: 'pipe', stderr: 'pipe' },
      )
      expect(`${emit.stderr}`.split('\n').filter((line) => line.includes('error:'))).toEqual([])
      expect(emit.exitCode).toBe(0)

      const barrier = Bun.spawnSync([join(library, 'scripts/check-facade-interface.sh'), interfaceFile], { stdout: 'pipe', stderr: 'pipe' })
      expect(`${barrier.stdout}${barrier.stderr}`).not.toContain('LEAK')
      expect(barrier.exitCode).toBe(0)
      const text = await readFile(interfaceFile, 'utf8')
      for (const declaration of ['public enum Contracts', 'public struct ContractError', 'public enum Orders : ShopReact::Contract', 'public protocol OrdersProvider', 'extension ShopReact::SurfaceViewController : ShopReact::ContractSurface']) {
        expect(text).toContain(declaration)
      }
      expect(text).toMatch(/@frozen public enum ConsumerTarget/)
      expect(text).toMatch(/@frozen public enum Reason/)

      // A Swift 6 app: provides and consumes the contract, and switches over the library's enums without `@unknown default`.
      const client = join(pkg, 'Client.swift')
      await writeFile(
        client,
        [
          'import ShopReact',
          '',
          '@MainActor final class OrdersHost: OrdersProvider {',
          '  func showOrder(id: String) -> Bool { !id.isEmpty }',
          '}',
          '',
          '@MainActor func use() throws -> Bool {',
          '  let provision = try Contracts.provide(Orders.self, OrdersHost())',
          '  _ = provision',
          '  return try Contracts.consume(Orders.self).showOrder(id: "1")',
          '}',
          '',
          'func describe(_ reason: ContractError.Reason) -> String {',
          '  switch reason {',
          '  case .noProvider: "no provider"',
          '  case .notProvidedHere(let id): id',
          '  case .contractMismatch(let bundle, _): bundle',
          '  case .runtimeGone: "gone"',
          '  case .wrongThread: "thread"',
          '  case .providerFailed(let message): message',
          '  }',
          '}',
          '',
          'func describe(_ target: ConsumerTarget) -> String {',
          '  switch target {',
          '  case .anyProvider: "any"',
          '  case .named(let id): id',
          '  }',
          '}',
          '',
        ].join('\n'),
      )
      const typecheck = Bun.spawnSync(['xcrun', '-sdk', 'iphonesimulator', 'swiftc', '-typecheck', '-swift-version', '6', '-target', triple, '-I', modules, client], { stdout: 'pipe', stderr: 'pipe' })
      expect(`${typecheck.stdout}${typecheck.stderr}`.split('\n').filter((line) => line.includes('error:') || line.includes('warning:'))).toEqual([])
      expect(typecheck.exitCode).toBe(0)
    },
    300_000,
  )
})
