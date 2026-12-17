#!/usr/bin/env bun
// Checks the Markdown files of the public tree against names.json.
// Usage: bun scripts/names/check.ts [--names <file>] [--skip <directory-name>]... <file-or-directory>...
// Fails (exit 1) when a file holds an unresolved {{TOKEN}}, or an import in a Swift or Kotlin snippet that
// contradicts the native names in names.json. Exit 2 is a usage error. No dependencies.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

export interface Names {
  NATIVE_IMPORT: string
  NATIVE_CORE: string
  /** The Swift module of the contract library (`nitro-ui-brownfield-contract`). */
  NATIVE_CONTRACT_IMPORT: string
  NATIVE_KOTLIN_PACKAGE: string
  systemSwiftModules: string[]
  [key: string]: unknown
}

export interface Finding {
  file: string
  line: number
  rule: 'unresolved-token' | 'native-import'
  message: string
}

// Skipped at any depth: dependency and build directories, and hidden directories (version control, caches, tool and
// editor state).
const SKIP_ANYWHERE = new Set(['node_modules', 'build', 'dist'])

function skippedAnywhere(name: string): boolean {
  return SKIP_ANYWHERE.has(name) || name.startsWith('.')
}

/** `skipAtTop`: directory names skipped only directly under a scanned directory (`--skip <name>`). */
export function markdownFiles(target: string, skipAtTop: ReadonlySet<string> = new Set(), top = true): string[] {
  const path = resolve(target)
  if (!existsSync(path)) throw new Error(`no such file or directory: ${target}`)
  if (statSync(path).isFile()) return [path]
  const found: string[] = []
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (skippedAnywhere(entry.name) || (top && skipAtTop.has(entry.name))) continue
      found.push(...markdownFiles(join(path, entry.name), skipAtTop, false))
    } else if (/\.(md|mdx)$/.test(entry.name)) found.push(join(path, entry.name))
  }
  return found.sort()
}

export function checkText(file: string, text: string, names: Names): Finding[] {
  const findings: Finding[] = []
  const lines = text.split('\n')
  let fence: string | undefined
  lines.forEach((content, index) => {
    const line = index + 1
    for (const token of content.matchAll(/\{\{([A-Z][A-Z0-9_]*)\}\}/g)) {
      const known = token[1]! in names
      findings.push({ file, line, rule: 'unresolved-token', message: `{{${token[1]}}} is not resolved${known ? `; write its value from names.json` : ' and names.json does not declare it'}` })
    }
    const opening = content.match(/^\s*(```+|~~~+)\s*([A-Za-z]*)/)
    if (opening) {
      fence = fence === undefined ? (opening[2] ?? '').toLowerCase() : undefined
      return
    }
    if (fence === 'swift') {
      const module = content.match(/^\s*(?:@_exported\s+)?import\s+(?:(?:struct|class|enum|protocol|func|var|let|typealias)\s+)?([A-Za-z_][A-Za-z0-9_]*)/)?.[1]
      if (module !== undefined && /brownfield/i.test(module) && ![names.NATIVE_IMPORT, names.NATIVE_CORE, names.NATIVE_CONTRACT_IMPORT].includes(module)) {
        findings.push({ file, line, rule: 'native-import', message: `import ${module}: the native import is ${names.NATIVE_IMPORT} (core ${names.NATIVE_CORE}, contract library ${names.NATIVE_CONTRACT_IMPORT})` })
      }
    } else if (fence === 'kotlin' || fence === 'kt') {
      const path = content.match(/^\s*import\s+([A-Za-z0-9_.]+)/)?.[1]
      if (path !== undefined && /(^|\.)brownfield(\.|$)/i.test(path) && !path.startsWith(`${names.NATIVE_KOTLIN_PACKAGE}.`) && !path.startsWith('com.margelo.nitro.brownfield.')) {
        findings.push({ file, line, rule: 'native-import', message: `import ${path}: the Kotlin package is ${names.NATIVE_KOTLIN_PACKAGE}` })
      }
    }
  })
  return findings
}

export function check(targets: string[], names: Names, base = process.cwd(), skipAtTop: ReadonlySet<string> = new Set()): Finding[] {
  const findings: Finding[] = []
  for (const target of targets) {
    for (const file of markdownFiles(target, skipAtTop)) findings.push(...checkText(relative(base, file), readFileSync(file, 'utf8'), names))
  }
  return findings
}

export function defaultNamesFile(): string {
  const root = dirname(dirname(import.meta.dirname))
  return [join(root, 'names.json'), join(root, 'public-root', 'names.json')].find(existsSync) ?? join(root, 'names.json')
}

function main(argv: string[]): number {
  let namesFile = defaultNamesFile()
  const targets: string[] = []
  const skip = new Set<string>()
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index]!
    if (argument === '--names') namesFile = resolve(argv[++index] ?? '')
    else if (argument === '--skip') skip.add(argv[++index] ?? '')
    else if (argument === '-h' || argument === '--help') {
      console.log('usage: bun scripts/names/check.ts [--names <file>] [--skip <directory-name>]... <file-or-directory>...')
      return 0
    } else targets.push(argument)
  }
  if (targets.length === 0) {
    console.error('check: give at least one file or directory')
    return 2
  }
  let names: Names
  try {
    names = JSON.parse(readFileSync(namesFile, 'utf8')) as Names
  } catch (error) {
    console.error(`check: cannot read ${namesFile}: ${(error as Error).message}`)
    return 2
  }
  let findings: Finding[]
  try {
    findings = check(targets, names, process.cwd(), skip)
  } catch (error) {
    console.error(`check: ${(error as Error).message}`)
    return 2
  }
  for (const finding of findings) console.log(`${finding.file}:${finding.line} ${finding.rule} ${finding.message}`)
  console.log(findings.length === 0 ? 'names: ok' : `names: ${findings.length} finding${findings.length === 1 ? '' : 's'}`)
  return findings.length === 0 ? 0 : 1
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
