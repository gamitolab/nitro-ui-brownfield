import { describe, expect, test } from 'bun:test'
import { copyFile, mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { xcodeTool } from './swift-typecheck'

// The iOS binary manifest (scripts/ios/binary-package.swift), staged as nuib package stages it (ios/ and nitrogen/
// linked from the library), read with `swift package dump-package`: no build.

const library = resolve(import.meta.dir, '../../nitro-ui-brownfield')

interface Manifest {
  products: { name: string; targets: string[] }[]
  dependencies: { fileSystem?: { path: string }[] }[]
  targets: { name: string; path?: string; exclude: string[]; sources?: string[]; dependencies: { product?: (string | null)[]; target?: (string | null)[] }[]; settings: unknown[] }[]
}

/**
 * A contract library as nuib package links it into the staging package (`contract/`) for a project with contracts:
 * its nitro.json and the folders the generator and nitrogen fill, one file each.
 */
async function contractLibrary(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'nuib-contract-library-'))
  const files = [
    'nitro.json',
    'generated/swift/core/HybridOrders.swift',
    'nitrogen/generated/apple/swift/HybridOrdersSpec.swift',
    'nitrogen/generated/apple/NitroBrownfieldContractCoreAppleCxx/NitroBrownfieldContractCore-Swift-Cxx-Umbrella.cpp',
    'nitrogen/generated/apple/NitroBrownfieldContractCoreAutolinking.mm',
    'nitrogen/generated/apple/NitroBrownfieldContractCoreAutolinking.cpp',
    'nitrogen/generated/apple/NitroBrownfieldContractCore-Swift-Cxx-Bridge.cpp',
    'nitrogen/generated/apple/c++/HybridOrdersSpecSwift.cpp',
    'nitrogen/generated/apple/c++/include/HybridOrdersSpecSwift.hpp',
    'nitrogen/generated/shared/c++/HybridOrdersSpec.cpp',
    'nitrogen/generated/shared/c++/include/HybridOrdersSpec.hpp',
    'ios/Sources/NitroBrownfieldContract/Contracts.swift',
  ]
  for (const file of files) {
    await mkdir(join(directory, file, '..'), { recursive: true })
    await writeFile(join(directory, file), '')
  }
  return directory
}

/**
 * Stages the manifest and dumps it. `modules` is the list `nuib package` writes for the project's own Nitro modules,
 * `contract` the contract library it links for a project with contracts, `name` the artifact's name.
 */
async function manifest(modules?: string, options: { contract?: string; name?: string } = {}): Promise<Manifest> {
  const pkg = join(await mkdtemp(join(tmpdir(), 'nuib-binary-package-')), 'pkg')
  for (const directory of ['content', 'interface', 'facade']) await mkdir(join(pkg, directory), { recursive: true })
  await copyFile(join(library, 'scripts/ios/binary-package.swift'), join(pkg, 'Package.swift'))
  for (const source of ['ios', 'nitrogen']) await symlink(join(library, source), join(pkg, source))
  if (modules !== undefined) {
    await mkdir(join(pkg, 'modules'))
    await writeFile(join(pkg, 'modules/modules.txt'), modules)
    await writeFile(join(pkg, 'modules/ProjectModules.cpp'), '')
  }
  if (options.contract !== undefined) await symlink(options.contract, join(pkg, 'contract'))
  if (options.name !== undefined) await writeFile(join(pkg, 'facade-name.txt'), `${options.name}\n`)
  const dump = Bun.spawnSync(['xcrun', 'swift', 'package', 'dump-package'], { cwd: pkg, stderr: 'pipe' })
  if (dump.exitCode !== 0) throw new Error(`swift package dump-package failed: ${dump.stderr.toString()}`)
  return JSON.parse(dump.stdout.toString()) as Manifest
}

const coreTarget = async () => (await manifest()).targets.find((target) => target.name === 'NitroBrownfieldCore')!

// Reading a Package.swift runs the Swift toolchain (xcrun swift): macOS with Xcode. The manifest serves the iOS build only.
const swift = xcodeTool('swift')

describe('iOS binary manifest', () => {
  test.skipIf(!swift)(`the core does not compile the library's unit tests (ios/Tests), as the source Package.swift does not${swift ? '' : ' (skipped: xcrun swift is not available, it needs macOS with Xcode)'}`, async () => {
    const core = await coreTarget()
    expect(core.sources).toContain('ios')
    expect(core.exclude).toContain('ios/Tests')
  }, 60_000)

  test.skipIf(!swift)("links the project's own Nitro modules into the one binary, with the target that registers them", async () => {
    const dumped = await manifest('app-nitrolinks NitroLinks\n')
    const modules = dumped.targets.find((target) => target.name === 'NitroBrownfieldModules')!
    expect(modules.sources).toEqual(['ProjectModules.cpp'])
    expect(modules.dependencies.map((dependency) => dependency.product?.[0])).toContain('NitroLinks')
    expect(dumped.products[0]!.targets).toContain('NitroBrownfieldModules')
    expect(JSON.stringify(dumped.dependencies)).toContain('app-nitrolinks')
  }, 60_000)

  test.skipIf(!swift)('a staging package without the list has no such target', async () => {
    const dumped = await manifest()
    expect(dumped.targets.map((target) => target.name)).not.toContain('NitroBrownfieldModules')
    expect(dumped.products[0]!.targets).not.toContain('NitroBrownfieldModules')
  }, 60_000)

  const CONTRACT_TARGETS = ['NitroBrownfieldContractCoreCxx', 'NitroBrownfieldContractCoreAppleCxx', 'NitroBrownfieldContractCore', 'NitroBrownfieldContractCoreSwiftBridge']

  test.skipIf(!swift)('a project with contracts: the contract core is four targets of the one product, its facade import aliased to the public module', async () => {
    const dumped = await manifest('app-nitrolinks NitroLinks\n', { contract: await contractLibrary(), name: 'ShopReact' })
    expect(dumped.products).toHaveLength(1)
    expect(dumped.products[0]!.name).toBe('ShopReact')
    for (const name of CONTRACT_TARGETS) expect(dumped.products[0]!.targets).toContain(name)
    const target = (name: string) => dumped.targets.find((candidate) => candidate.name === name)!
    const core = target('NitroBrownfieldContractCore')
    expect(core.path).toBe('contract')
    expect(core.sources).toEqual(['generated/swift/core', 'nitrogen/generated/apple/swift'])
    expect(core.exclude).toContain('ios')
    expect(core.dependencies.map((dependency) => dependency.target?.[0])).toContain('ShopReact')
    // One alias on the contract core: its `import NitroBrownfieldContract` is the facade. The base core keeps its own.
    expect(JSON.stringify(core.settings)).toContain('"-module-alias","NitroBrownfieldContract=ShopReact"')
    expect(JSON.stringify(core.settings)).not.toContain('NitroBrownfield=ShopReact"')
    expect(JSON.stringify(target('NitroBrownfieldCore').settings)).toContain('"-module-alias","NitroBrownfield=ShopReact"')
    // The autolinking that registers the contract's hybrid classes when the binary loads, so ProjectModules.cpp does not.
    expect(target('NitroBrownfieldContractCoreSwiftBridge').sources).toContain('NitroBrownfieldContractCoreAutolinking.mm')
    expect(target('NitroBrownfieldContractCoreCxx').path).toBe('contract/nitrogen/generated/shared/c++')
    // The contract library is compiled here, never linked as a package of its own.
    expect(JSON.stringify(dumped.dependencies)).not.toContain('nitrobrownfieldcontract')
    expect(target('ShopReactModules').dependencies.map((dependency) => dependency.product?.[0])).not.toContain('NitroBrownfieldContractCore')
  }, 60_000)

  test.skipIf(!swift)('a project without contracts (no contract/ link): no contract target', async () => {
    const dumped = await manifest(undefined, { name: 'ShopReact' })
    for (const name of CONTRACT_TARGETS) {
      expect(dumped.targets.map((target) => target.name)).not.toContain(name)
      expect(dumped.products[0]!.targets).not.toContain(name)
    }
  }, 60_000)
})
