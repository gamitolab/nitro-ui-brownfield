import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { neutralizeDsymRelocations } from '../../src/platform/dsym'

describe('the dSYM relocation map names no build path', () => {
  test("dsymutil's binary-path becomes the binary's name; the rest of the file is kept", async () => {
    const dsym = join(await mkdtemp(join(tmpdir(), 'nuib-dsym-')), 'Shop.framework.dSYM')
    const yml = join(dsym, 'Contents/Resources/Relocations/aarch64/Shop.yml')
    await mkdir(join(yml, '..'), { recursive: true })
    const built = ['', 'Users', 'builder', 'repo', 'dd/Build/Products/Release-iphoneos/PackageFrameworks/Shop.framework/Shop'].join('/')
    await writeFile(yml, `---\ntriple:          'arm64-apple-darwin'\nbinary-path:     '${built}'\nrelocations:\n  - { offset: 0x1 }\n...\n`)
    expect(await neutralizeDsymRelocations(dsym)).toBe(1)
    expect(await readFile(yml, 'utf8')).toBe("---\ntriple:          'arm64-apple-darwin'\nbinary-path:     'Shop'\nrelocations:\n  - { offset: 0x1 }\n...\n")
  })

  test('a dSYM without relocations is left alone', async () => {
    const dsym = await mkdtemp(join(tmpdir(), 'nuib-dsym-'))
    expect(await neutralizeDsymRelocations(dsym)).toBe(0)
  })
})
