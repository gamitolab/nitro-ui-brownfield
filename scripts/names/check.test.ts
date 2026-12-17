import { describe, expect, test } from 'bun:test'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { check, checkText, type Names } from './check'

const names: Names = {
  NATIVE_IMPORT: 'NitroBrownfield',
  NATIVE_CORE: 'NitroBrownfieldCore',
  NATIVE_CONTRACT_IMPORT: 'NitroBrownfieldContract',
  NATIVE_KOTLIN_PACKAGE: 'nitroui.brownfield',
  CLI_BIN: 'nuib',
  systemSwiftModules: ['UIKit'],
}
const fence = (language: string, body: string) => ['text', '```' + language, body, '```'].join('\n')

describe('unresolved tokens', () => {
  test('a known token is reported with its line and says to write the value', () => {
    const [finding] = checkText('a.md', 'line one\nrun {{CLI_BIN}} patches', names)
    expect(finding).toMatchObject({ file: 'a.md', line: 2, rule: 'unresolved-token' })
    expect(finding!.message).toContain('write its value')
  })
  test('an undeclared token is reported as undeclared', () => {
    expect(checkText('a.md', '{{PATCH_COMMAND}}', names)[0]!.message).toContain('does not declare it')
  })
  test('text without tokens and single braces are clean', () => {
    expect(checkText('a.md', 'const x = { a: 1 }\n{{lower}}', names)).toEqual([])
  })
})

describe('native import', () => {
  test('the right module and a generated facade name pass', () => {
    expect(checkText('a.md', fence('swift', 'import NitroBrownfield\nimport UIKit\nimport HostUI'), names)).toEqual([])
  })
  test('the core module passes', () => {
    expect(checkText('a.md', fence('swift', 'import NitroBrownfieldCore'), names)).toEqual([])
  })
  test('the contract library module passes', () => {
    expect(checkText('a.md', fence('swift', 'import NitroBrownfield\nimport NitroBrownfieldContract'), names)).toEqual([])
  })
  test('a misspelled contract library module fails', () => {
    expect(checkText('a.md', fence('swift', 'import NitroBrownfieldContracts'), names)[0]).toMatchObject({ rule: 'native-import' })
  })
  test('another module that names brownfield fails', () => {
    const findings = checkText('a.md', fence('swift', 'import UIKit\nimport NitroUIBrownfield'), names)
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ rule: 'native-import', line: 4 })
  })
  test('an import outside a Swift block is not checked', () => {
    expect(checkText('a.md', fence('ts', 'import NitroUIBrownfield from "x"'), names)).toEqual([])
  })
  test('a Kotlin import from another brownfield package fails, the right one passes', () => {
    expect(checkText('a.md', fence('kotlin', 'import nitroui.brownfield.BootPolicy'), names)).toEqual([])
    expect(checkText('a.md', fence('kotlin', 'import other.brownfield.BootPolicy'), names)).toHaveLength(1)
  })
})

describe('check over files', () => {
  test('walks directories, skips generated and hidden ones and the top-level names given to skip, reads only Markdown', () => {
    const root = mkdtempSync(join(tmpdir(), 'names-check-'))
    mkdirSync(join(root, 'node_modules'))
    mkdirSync(join(root, 'sub'))
    mkdirSync(join(root, 'notes'))
    mkdirSync(join(root, 'sub', 'notes'), { recursive: true })
    mkdirSync(join(root, '.tool'))
    mkdirSync(join(root, 'sub', 'docs'))
    writeFileSync(join(root, 'notes', 'skipped.md'), '{{CLI_BIN}}')
    writeFileSync(join(root, 'sub', 'notes', 'kept.md'), '{{CLI_BIN}}')
    writeFileSync(join(root, '.tool', 'hidden.md'), '{{CLI_BIN}}')
    writeFileSync(join(root, 'sub', 'docs', 'public.md'), '{{CLI_BIN}}')
    writeFileSync(join(root, 'ok.md'), 'fine')
    writeFileSync(join(root, 'sub', 'bad.md'), '{{CLI_BIN}}')
    writeFileSync(join(root, 'node_modules', 'skipped.md'), '{{CLI_BIN}}')
    writeFileSync(join(root, 'notes.txt'), '{{CLI_BIN}}')
    const findings = check([root], names, root, new Set(['notes']))
    expect(findings.map((f) => f.file)).toEqual([join('sub', 'bad.md'), join('sub', 'docs', 'public.md'), join('sub', 'notes', 'kept.md')])
    expect(check([root], names, root).map((f) => f.file)).toContain(join('notes', 'skipped.md'))
  })
  test('a missing path throws', () => {
    expect(() => check([join(tmpdir(), 'names-check-does-not-exist')], names)).toThrow('no such file')
  })
})
