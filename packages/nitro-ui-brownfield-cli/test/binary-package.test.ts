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
  targets: { name: string; exclude: string[]; sources?: string[]; dependencies: { product?: (string | null)[] }[] }[]
}

/** Stages the manifest and dumps it. `modules` is the list `nuib package` writes for the project's own Nitro modules. */
async function manifest(modules?: string): Promise<Manifest> {
  const pkg = join(await mkdtemp(join(tmpdir(), 'nuib-binary-package-')), 'pkg')
  for (const directory of ['content', 'interface', 'facade']) await mkdir(join(pkg, directory), { recursive: true })
  await copyFile(join(library, 'scripts/ios/binary-package.swift'), join(pkg, 'Package.swift'))
  for (const source of ['ios', 'nitrogen']) await symlink(join(library, source), join(pkg, source))
  if (modules !== undefined) {
    await mkdir(join(pkg, 'modules'))
    await writeFile(join(pkg, 'modules/modules.txt'), modules)
    await writeFile(join(pkg, 'modules/ProjectModules.cpp'), '')
  }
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
})
