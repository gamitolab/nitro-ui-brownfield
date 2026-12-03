import { describe, expect, test } from 'bun:test'
import { lstat, mkdir, mkdtemp, readFile, readlink, symlink, writeFile, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { directoryEntries, listZip, readZipEntry, writeZip, ZipError } from '../src/zip'

const unzip = Bun.which('unzip') !== null
const zip = Bun.which('zip') !== null
const ditto = process.platform === 'darwin' && Bun.which('ditto') !== null

/** A framework-shaped tree: nested directories, an executable binary, a plain file, a relative symbolic link. */
async function tree(): Promise<string> {
  const root = join(await mkdtemp(join(tmpdir(), 'nuib-zip-')), 'ShopReact.xcframework')
  await mkdir(join(root, 'ios-arm64/ShopReact.framework/Headers'), { recursive: true })
  await writeFile(join(root, 'Info.plist'), '<plist version="1.0"><dict/></plist>\n')
  await writeFile(join(root, 'ios-arm64/ShopReact.framework/ShopReact'), Buffer.from(Array.from({ length: 70_000 }, (_, index) => (index * 7) % 251)))
  await chmod(join(root, 'ios-arm64/ShopReact.framework/ShopReact'), 0o755)
  await writeFile(join(root, 'ios-arm64/ShopReact.framework/Headers/ShopReact.h'), '// header\n')
  await writeFile(join(root, 'ios-arm64/ShopReact.framework/empty'), '')
  await symlink('Headers/ShopReact.h', join(root, 'ios-arm64/ShopReact.framework/Current.h'))
  return root
}

/** Extracts with `command` into a new directory and compares every path with the source: bytes, link targets, modes. */
async function sameTree(source: string, extracted: string) {
  const entries = await directoryEntries(source)
  for (const entry of entries) {
    const path = join(extracted, entry.path)
    const info = await lstat(path)
    if (entry.kind === 'symlink') {
      expect(info.isSymbolicLink()).toBe(true)
      expect(await readlink(path)).toBe(entry.target)
    } else if (entry.kind === 'directory') {
      expect(info.isDirectory()).toBe(true)
    } else {
      expect(info.isFile()).toBe(true)
      expect((await readFile(path)).equals(Buffer.from(entry.data))).toBe(true)
      expect(info.mode & 0o777).toBe(entry.executable === true ? 0o755 : 0o644)
    }
  }
}

describe('zip archives written in JavaScript', () => {
  test('the directory is archived under its own name, sorted, with modes and links; the same tree gives the same bytes', async () => {
    const root = await tree()
    const bytes = writeZip(await directoryEntries(root))
    expect(writeZip(await directoryEntries(root)).equals(bytes)).toBe(true)
    const listing = listZip(bytes)
    expect(listing.map((entry) => entry.path)).toEqual([
      'ShopReact.xcframework/',
      'ShopReact.xcframework/Info.plist',
      'ShopReact.xcframework/ios-arm64/',
      'ShopReact.xcframework/ios-arm64/ShopReact.framework/',
      'ShopReact.xcframework/ios-arm64/ShopReact.framework/Current.h',
      'ShopReact.xcframework/ios-arm64/ShopReact.framework/Headers/',
      'ShopReact.xcframework/ios-arm64/ShopReact.framework/Headers/ShopReact.h',
      'ShopReact.xcframework/ios-arm64/ShopReact.framework/ShopReact',
      'ShopReact.xcframework/ios-arm64/ShopReact.framework/empty',
    ])
    const mode = (path: string) => listing.find((entry) => entry.path === path)!.mode
    expect(mode('ShopReact.xcframework/ios-arm64/ShopReact.framework/Current.h')).toBe(0o120755)
    expect(mode('ShopReact.xcframework/ios-arm64/ShopReact.framework/ShopReact')).toBe(0o100755)
    expect(mode('ShopReact.xcframework/Info.plist')).toBe(0o100644)
    expect(mode('ShopReact.xcframework/ios-arm64/')).toBe(0o040755)
    expect(readZipEntry(bytes, 'ShopReact.xcframework/ios-arm64/ShopReact.framework/ShopReact')!.equals(await readFile(join(root, 'ios-arm64/ShopReact.framework/ShopReact')))).toBe(true)
    expect(readZipEntry(bytes, 'ShopReact.xcframework/ios-arm64/ShopReact.framework/Current.h')!.toString()).toBe('Headers/ShopReact.h')
    expect(readZipEntry(bytes, 'ShopReact.xcframework/ios-arm64/ShopReact.framework/empty')!.length).toBe(0)
    expect(readZipEntry(bytes, 'missing')).toBeUndefined()
  })

  test.skipIf(!unzip)(`unzip extracts the same tree, links as links${unzip ? '' : ' (skipped: unzip is not installed)'}`, async () => {
    const root = await tree()
    const archive = join(await mkdtemp(join(tmpdir(), 'nuib-zip-out-')), 'a.zip')
    await writeFile(archive, writeZip(await directoryEntries(root)))
    const target = await mkdtemp(join(tmpdir(), 'nuib-unzip-'))
    const result = Bun.spawnSync(['unzip', '-q', archive, '-d', target], { stderr: 'pipe' })
    expect(result.stderr.toString()).toBe('')
    expect(result.exitCode).toBe(0)
    expect(Bun.spawnSync(['unzip', '-tq', archive]).exitCode).toBe(0)
    await sameTree(root, target)
  })

  test.skipIf(!ditto)(`ditto (how Xcode and SwiftPM expand archives on macOS) extracts the same tree${ditto ? '' : ' (skipped: ditto exists on macOS only)'}`, async () => {
    const root = await tree()
    const archive = join(await mkdtemp(join(tmpdir(), 'nuib-zip-out-')), 'a.zip')
    await writeFile(archive, writeZip(await directoryEntries(root)))
    const target = await mkdtemp(join(tmpdir(), 'nuib-ditto-'))
    const result = Bun.spawnSync(['ditto', '-x', '-k', archive, target], { stderr: 'pipe' })
    expect(result.stderr.toString()).toBe('')
    expect(result.exitCode).toBe(0)
    await sameTree(root, target)
  })

  test.skipIf(!zip)(`an archive written by Info-ZIP zip (extra fields in its headers, as other archivers write) is read${zip ? '' : ' (skipped: zip is not installed)'}`, async () => {
    const root = await tree()
    const archive = join(await mkdtemp(join(tmpdir(), 'nuib-zip-out-')), 'a.zip')
    const made = Bun.spawnSync(['zip', '-qry', archive, 'ShopReact.xcframework'], { cwd: join(root, '..'), stderr: 'pipe' })
    expect(made.exitCode).toBe(0)
    const bytes = await readFile(archive)
    expect(readZipEntry(bytes, 'ShopReact.xcframework/Info.plist')!.toString()).toBe('<plist version="1.0"><dict/></plist>\n')
    expect(readZipEntry(bytes, 'ShopReact.xcframework/ios-arm64/ShopReact.framework/ShopReact')!.equals(await readFile(join(root, 'ios-arm64/ShopReact.framework/ShopReact')))).toBe(true)
    expect(readZipEntry(bytes, 'ShopReact.xcframework/ios-arm64/ShopReact.framework/Current.h')!.toString()).toBe('Headers/ShopReact.h')
  })

  test('invalid paths, duplicates and what is not a zip archive are refused', () => {
    expect(() => writeZip([{ path: 'a/../b', kind: 'directory' }])).toThrow(ZipError)
    expect(() => writeZip([{ path: 'a', kind: 'directory' }, { path: 'a/', kind: 'directory' }])).toThrow('a/ is in the archive twice')
    expect(() => listZip(Buffer.from('not a zip archive at all, not even close'))).toThrow('not a zip archive: no end of central directory record')
  })
})
