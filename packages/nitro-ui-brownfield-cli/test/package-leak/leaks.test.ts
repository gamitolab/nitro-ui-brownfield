import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { deflateSync, gzipSync } from 'node:zlib'
import { forbiddenFromEnvironment, formatLeakReport, scanBuffer, scanForLeaks, type LeakFinding } from '../../src/platform/leaks'
import { binary, homePath, zip } from './zip'

async function tree(files: Record<string, Buffer | string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'nuib-leaks-'))
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true })
    await writeFile(join(root, path), content)
  }
  return root
}

describe('scanBuffer: the built-in patterns', () => {
  const cases: [string, string, string][] = [
    ['macOS home', `${homePath('Users', 'src')}/a.c`, 'home-directory'],
    ['Linux home', `${homePath('home', 'work')}/b.cpp`, 'home-directory'],
    ['macOS temporary directory', '/private/var/folders/xy/abc/T/c.o', 'temporary-directory'],
    ['the same without /private', '/var/folders/xy/abc/T/c.o', 'temporary-directory'],
    ['Windows home', ['C:', 'Users', 'builder', 'src', 'd.c'].join('\\'), 'windows-home'],
  ]
  for (const [label, text, rule] of cases) {
    test(`${label}: one finding with offset and the printable run around it`, () => {
      const data = binary(text)
      const findings = scanBuffer('lib.so', data, [])
      expect(findings.length).toBe(1)
      expect(findings[0]!.rule).toBe(rule as LeakFinding['rule'])
      expect(findings[0]!.file).toBe('lib.so')
      expect(findings[0]!.offset).toBe(data.indexOf(Buffer.from(text)))
      expect(findings[0]!.text).toBe(text)
    })
  }

  test('a shared or relative path, a short string and plain code are clean', () => {
    expect(scanBuffer('a', binary('/Users/Shared/x ./src/a.c src/Users/x home/y'), [])).toEqual([])
  })

  test('extra forbidden substrings match case-insensitively and are reported as such', () => {
    const findings = scanBuffer('a', binary('built in My-Repo-Folder/src'), ['my-repo-folder'])
    expect(findings.map((finding) => [finding.rule, finding.match])).toEqual([['forbidden', 'My-Repo-Folder']])
  })
})

describe('scanBuffer: containers', () => {
  test('a leaking .so inside an AAR inside a jar-in-zip: the archive chain names the entry', () => {
    const so = binary(`${homePath('Users', 'repo')}/third-party/lws.c`)
    const jar = zip({ 'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\n', 'a/B.class': binary(`${homePath('home')}/B.java`) })
    const aar = zip({ 'jni/arm64-v8a/libX.so': so, 'classes.jar': jar, 'AndroidManifest.xml': '<manifest/>' })
    const findings = scanBuffer('x.aar', aar, [])
    expect(findings.map((finding) => finding.file).sort()).toEqual(['x.aar!/classes.jar!/a/B.class', 'x.aar!/jni/arm64-v8a/libX.so'])
    expect(findings.find((finding) => finding.file.endsWith('libX.so'))!.offset).toBe(so.indexOf(Buffer.from(homePath('Users'))))
  })

  test('stored entries, gzip and zlib-compressed ELF sections are opened too', () => {
    expect(scanBuffer('s.zip', zip({ 'a.txt': homePath('Users', 'a') }, 'store'), []).length).toBe(1)
    expect(scanBuffer('g.gz', gzipSync(Buffer.from(homePath('home', 'g'))), []).map((finding) => finding.file)).toEqual(['g.gz!/'])
    const elf = compressedElf(`${homePath('Users', 'dwarf')}/x.c`)
    expect(elf.includes(Buffer.from('builder'))).toBe(false)
    expect(scanBuffer('z.so', elf, []).map((finding) => [finding.file, finding.rule])).toEqual([['z.so!/.debug_str', 'home-directory']])
  })

  test('an entry it cannot read is a finding, never a silent pass', () => {
    const bad = zip({ 'a.txt': 'x' }, 'store')
    bad.writeUInt16LE(99, bad.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 10) // central directory: method 99
    expect(scanBuffer('bad.zip', bad, []).map((finding) => finding.rule)).toEqual(['unreadable'])
  })
})

describe('scanForLeaks over files and directories', () => {
  test('a clean Maven layout and a clean XCFramework: no finding, every file counted', async () => {
    const root = await tree({
      'maven/dev/example/a/1.0.0/a-1.0.0.aar': zip({ 'jni/arm64-v8a/libA.so': binary('./src/a.c'), 'classes.jar': zip({ 'A.class': 'class' }) }),
      'maven/dev/example/a/1.0.0/a-1.0.0.pom': '<project/>',
      'A.xcframework/Info.plist': '<plist/>',
      'A.xcframework/ios-arm64/A.framework/A': binary('A.swift', 'macho'),
    })
    const result = await scanForLeaks([root], { forbid: ['my-repo-folder'] })
    expect(result.findings).toEqual([])
    expect([result.files, result.entries]).toEqual([4, 3])
  })

  test('a leaking .so inside an AAR inside a Maven layout: path relative to the scanned root, offset in the entry', async () => {
    const leak = `${homePath('Users', 'repo')}/packages/net/third-party/lws.c`
    const root = await tree({ 'maven/dev/example/a/1.0.0/a-1.0.0.aar': zip({ 'jni/arm64-v8a/libA.so': binary(leak) }) })
    const result = await scanForLeaks([join(root, 'maven')], {})
    expect(result.findings.map((finding) => [finding.file, finding.text])).toEqual([[`maven/dev/example/a/1.0.0/a-1.0.0.aar!/jni/arm64-v8a/libA.so`, leak]])
    expect(result.findings[0]!.offset).toBe(binary(leak).indexOf(Buffer.from(leak)))
  })

  test('a leaking text file inside a zipped XCFramework', async () => {
    const root = await tree({
      'A.xcframework.zip': zip({ 'A.xcframework/ios-arm64/A.framework/Modules/A.swiftmodule/arm64-apple-ios.swiftinterface': `// swift-module-flags: -target arm64 -module-cache-path ${homePath('Users', 'cache')}\n` }),
    })
    const result = await scanForLeaks([join(root, 'A.xcframework.zip')], {})
    expect(result.findings.map((finding) => finding.file)).toEqual(['A.xcframework.zip!/A.xcframework/ios-arm64/A.framework/Modules/A.swiftmodule/arm64-apple-ios.swiftinterface'])
  })

  test('a symlink whose target leaks is reported; the link is not followed', async () => {
    const root = await tree({ 'A.framework/A': binary('clean', 'macho') })
    await symlink(homePath('Users', 'elsewhere'), join(root, 'A.framework/Link'))
    const result = await scanForLeaks([root], {})
    expect(result.findings.map((finding) => [finding.file, finding.rule])).toEqual([[`${basename(root)}/A.framework/Link -> (link target)`, 'home-directory']])
  })

  test('a missing input is an error', async () => {
    await expect(scanForLeaks([join(tmpdir(), 'nuib-no-such-artifact')], {})).rejects.toThrow('no such file or directory')
  })
})

describe('report and environment', () => {
  test('the report names file, offset and text, and caps the lines per file', () => {
    const findings: LeakFinding[] = Array.from({ length: 5 }, (_, index) => ({ file: 'lib.so', offset: index * 16, rule: 'home-directory', match: 'x', text: `t${index}` }))
    const report = formatLeakReport({ findings, files: 1, entries: 0, bytes: 10 }, 2)
    expect(report).toContain('lib.so: 5 findings')
    expect(report).toContain('  0x0 home-directory t0')
    expect(report).toContain('  0x10 home-directory t1')
    expect(report).toContain('  ... 3 more in this file')
    expect(report).toContain('5 findings in 1 files or entries (1 files and 0 archive entries scanned)')
    expect(formatLeakReport({ findings: [], files: 3, entries: 2, bytes: 10 })).toBe('no build-machine path in 3 files and 2 archive entries (10 bytes)')
  })

  test('ARTIFACT_LEAK_FORBID: comma or newline separated, blanks dropped', () => {
    expect(forbiddenFromEnvironment({ ARTIFACT_LEAK_FORBID: 'repo-folder, someone\n\n,x y' })).toEqual(['repo-folder', 'someone', 'x y'])
    expect(forbiddenFromEnvironment({})).toEqual([])
  })
})

/** A minimal little-endian ELF64 with one SHF_COMPRESSED (zlib) section `.debug_str` holding `text`. */
function compressedElf(text: string): Buffer {
  const payload = deflateSync(Buffer.from(text))
  const chdr = Buffer.alloc(24)
  chdr.writeUInt32LE(1, 0) // ELFCOMPRESS_ZLIB
  chdr.writeBigUInt64LE(BigInt(text.length), 8)
  chdr.writeBigUInt64LE(1n, 16)
  const section = Buffer.concat([chdr, payload])
  const names = Buffer.from('\0.debug_str\0.shstrtab\0')
  const header = Buffer.alloc(64)
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]).copy(header)
  const sectionOffset = 64
  const namesOffset = sectionOffset + section.length
  const tableOffset = namesOffset + names.length
  header.writeBigUInt64LE(BigInt(tableOffset), 40) // e_shoff
  header.writeUInt16LE(64, 58) // e_shentsize
  header.writeUInt16LE(3, 60) // e_shnum
  header.writeUInt16LE(2, 62) // e_shstrndx
  const entry = (name: number, flags: bigint, offset: number, size: number) => {
    const sh = Buffer.alloc(64)
    sh.writeUInt32LE(name, 0)
    sh.writeUInt32LE(1, 4)
    sh.writeBigUInt64LE(flags, 8)
    sh.writeBigUInt64LE(BigInt(offset), 24)
    sh.writeBigUInt64LE(BigInt(size), 32)
    return sh
  }
  return Buffer.concat([header, section, names, Buffer.alloc(64), entry(1, 0x800n, sectionOffset, section.length), entry(12, 0n, namesOffset, names.length)])
}
