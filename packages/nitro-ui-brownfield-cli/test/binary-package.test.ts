import { describe, expect, test } from 'bun:test'
import { copyFile, mkdir, mkdtemp, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// The iOS binary manifest (scripts/ios/binary-package.swift), staged as nuib package stages it (ios/ and nitrogen/
// linked from the library), read with `swift package dump-package`: no build.

const library = resolve(import.meta.dir, '../../nitro-ui-brownfield')

async function coreTarget() {
  const pkg = join(await mkdtemp(join(tmpdir(), 'nuib-binary-package-')), 'pkg')
  for (const directory of ['content', 'interface', 'facade']) await mkdir(join(pkg, directory), { recursive: true })
  await copyFile(join(library, 'scripts/ios/binary-package.swift'), join(pkg, 'Package.swift'))
  for (const source of ['ios', 'nitrogen']) await symlink(join(library, source), join(pkg, source))
  const dump = Bun.spawnSync(['xcrun', 'swift', 'package', 'dump-package'], { cwd: pkg, stderr: 'pipe' })
  if (dump.exitCode !== 0) throw new Error(`swift package dump-package failed: ${dump.stderr.toString()}`)
  const manifest = JSON.parse(dump.stdout.toString()) as { targets: { name: string; exclude: string[]; sources?: string[] }[] }
  return manifest.targets.find((target) => target.name === 'NitroBrownfieldCore')!
}

describe('iOS binary manifest', () => {
  test('the core does not compile the library\'s unit tests (ios/Tests), as the source Package.swift does not', async () => {
    if (Bun.spawnSync(['xcrun', '--find', 'swift'], { stdout: 'ignore', stderr: 'ignore' }).exitCode !== 0) {
      return console.warn('xcrun swift is not available: the binary manifest check is skipped')
    }
    const core = await coreTarget()
    expect(core.sources).toContain('ios')
    expect(core.exclude).toContain('ios/Tests')
  }, 60_000)
})
