// Builds the CLI for Node: every module the bin reaches (src/cli.ts and its relative imports) is transpiled one to
// one into dist/, with relative specifiers rewritten to the emitted .js files, so dist/ mirrors src/ and modules that
// locate files from their own path (viewer templates, the patch set) keep working. Fails when a module the bin reaches
// uses a Bun-only API outside the temporary allow list below (empty), loads code through a computed import outside
// BUN_LOADERS and NODE_LOADERS, or when the commands that reach the allow list or BUN_LOADERS differ from
// src/runtime.ts BUN_RUNTIME_COMMANDS.
//
//   bun scripts/build.ts            build into dist/
//   bun scripts/build.ts --check    only run the checks
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

export const PACKAGE_ROOT = resolve(import.meta.dirname, '..')

/**
 * Modules that still use Bun-only APIs and are not ported yet (temporary). Remove an entry
 * when its file is ported; the build then fails if the file still uses one. Paths are relative to src/. Empty since
 * the last entry was ported.
 */
export const BUN_ONLY_ALLOW_LIST: Record<string, string> = {}

/**
 * Modules that load code in process through a computed specifier (`import(join(...))`), which this check cannot read.
 * Each entry says what it loads and why that needs Bun; the commands that reach it need Bun as the runtime, like those
 * that reach the allow list. Not temporary: it is what the code does. A computed import elsewhere fails the build.
 */
export const BUN_LOADERS: Record<string, string> = {
  'platform/module-setup.ts':
    "imports scripts/android/module-setup.mjs from the installed nitro-ui-brownfield, the generator the library's Gradle build also runs: plain JavaScript, loaded by path because the CLI does not depend on the library",
  'publish/sourcemap.ts':
    "imports the TypeScript sources of nitro-ui-bundler, nitro-hermes and nitro-ui-cli from node_modules: Node does not strip types under node_modules, and that code uses Bun's APIs",
}

/**
 * Modules that load plain JavaScript in process through a computed specifier, where that JavaScript runs on Node as it
 * is. They are declared like the loaders above, but they gate nothing: the commands that reach them keep running on
 * Node (`nuib check` and `nuib publish` among them).
 */
export const NODE_LOADERS: Record<string, string> = {
  'contracts/generator.ts':
    'imports the generator entry of the nitro-ui-brownfield-contract installed in the project (its package.json exports, ./generator): compiled ES modules for Node 24, loaded by path because the CLI does not depend on the package',
}

/** The module each command's code starts from (cli.ts dispatches to these). */
export const COMMAND_MODULES: Record<string, string> = {
  package: 'commands/package.ts',
  dev: 'commands/dev.ts',
  link: 'commands/link.ts',
  unlink: 'commands/link.ts',
  check: 'commands/check.ts',
  publish: 'commands/publish.ts',
  patches: 'patches/commands.ts',
}

const BUN_ONLY: { pattern: RegExp; what: string }[] = [
  { pattern: /\bBun\.\w/, what: 'Bun global' },
  { pattern: /\bfrom\s+['"]bun(:[^'"]*)?['"]|\bimport\s+['"]bun(:[^'"]*)?['"]|\bimport\(\s*['"]bun(:[^'"]*)?['"]/, what: 'bun module import' },
  { pattern: /\bimport\.meta\.(dir|main|path|file)\b/, what: 'Bun-only import.meta property' },
  { pattern: /\bprocess\.execPath\b/, what: 'process.execPath (the Bun executable only under Bun)' },
  { pattern: /\bimport\(\s*(?!['"`])[^)\s]/, what: 'dynamic import of a computed specifier' },
]

/**
 * A use of process.execPath is not Bun-only when it is guarded by a Bun runtime check on the same line, or when the
 * line says that either runtime is meant (`// either runtime`: this process's executable, Bun under Bun, Node under
 * Node).
 */
const GUARDED = /process\.versions\.bun\s*!==\s*undefined|\/\/ either runtime\b/

export interface Finding {
  file: string
  line: number
  what: string
  text: string
}

const SPECIFIER = /(\bimport\s+(?!type\b)[^'";]*?\bfrom\s*|\bexport\s+(?!type\b)[^'";]*?\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]*)\2/g

/** The relative specifiers of a module that are loaded at run time (type-only imports and exports are skipped). */
export function runtimeSpecifiers(source: string): string[] {
  const found: string[] = []
  for (const match of source.matchAll(SPECIFIER)) found.push(match[3]!)
  return found
}

/** Resolves a relative specifier on disk: the file itself, then .ts, then a directory's index.ts. */
export function resolveSpecifier(fromFile: string, specifier: string): string {
  const base = resolve(dirname(fromFile), specifier)
  for (const candidate of [base, `${base}.ts`, join(base, 'index.ts')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  }
  throw new Error(`${fromFile}: cannot resolve "${specifier}"`)
}

/** Every module reachable from `entry` through run-time relative imports, as absolute paths. */
export function reachable(entry: string): string[] {
  const seen = new Set<string>()
  const queue = [resolve(entry)]
  while (queue.length > 0) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    if (!file.endsWith('.ts')) continue
    for (const specifier of runtimeSpecifiers(readFileSync(file, 'utf8'))) queue.push(resolveSpecifier(file, specifier))
  }
  return [...seen].sort()
}

/** Bun-only API uses in the given modules; comment lines are skipped. */
export function bunOnlyUses(files: string[], srcDir: string): Finding[] {
  const findings: Finding[] = []
  for (const file of files) {
    if (!file.endsWith('.ts')) continue
    readFileSync(file, 'utf8').split('\n').forEach((text, index) => {
      const trimmed = text.trim()
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return
      for (const { pattern, what } of BUN_ONLY) {
        if (!pattern.test(text)) continue
        if (what.startsWith('process.execPath') && GUARDED.test(text)) continue
        findings.push({ file: relative(srcDir, file), line: index + 1, what, text: trimmed })
      }
    })
  }
  return findings
}

export interface CheckResult {
  errors: string[]
  /** Uses inside allow-listed files: the remaining work, reported but not failing. */
  allowed: Finding[]
  /** Computed imports inside the declared loaders (BUN_LOADERS and NODE_LOADERS). */
  loaded: Finding[]
  /** Commands whose code reaches an allow-listed file or a loader. */
  bunRuntimeCommands: string[]
}

export function check(
  srcDir: string,
  allowList: Record<string, string>,
  commandModules: Record<string, string>,
  declared: readonly string[],
  loaders: Record<string, string> = {},
  nodeLoaders: Record<string, string> = {},
): CheckResult {
  const errors: string[] = []
  const files = reachable(join(srcDir, 'cli.ts'))
  const findings = bunOnlyUses(files, srcDir)
  const isLoad = (finding: Finding) => finding.what === 'dynamic import of a computed specifier' && (finding.file in loaders || finding.file in nodeLoaders)
  const allowed = findings.filter((finding) => finding.file in allowList && !isLoad(finding))
  const loaded = findings.filter(isLoad)
  for (const finding of findings.filter((f) => !(f.file in allowList) && !isLoad(f))) {
    errors.push(`src/${finding.file}:${finding.line}: ${finding.what} is reachable from the bin and does not run on Node: ${finding.text}`)
  }
  for (const file of Object.keys(allowList)) {
    if (!allowed.some((finding) => finding.file === file)) errors.push(`src/${file} is on the Bun-only allow list but uses no Bun-only API any more (or is not reached): remove it from the list`)
  }
  for (const file of Object.keys(loaders)) {
    if (!loaded.some((finding) => finding.file === file)) errors.push(`src/${file} is in BUN_LOADERS but has no computed import any more (or is not reached): remove it`)
  }
  for (const file of Object.keys(nodeLoaders)) {
    if (file in loaders) errors.push(`src/${file} is in both BUN_LOADERS and NODE_LOADERS: it is one or the other`)
    if (!loaded.some((finding) => finding.file === file)) errors.push(`src/${file} is in NODE_LOADERS but has no computed import any more (or is not reached): remove it`)
  }
  const gated = new Set([...Object.keys(allowList), ...Object.keys(loaders)])
  const bunRuntimeCommands = Object.entries(commandModules)
    .filter(([, module]) => reachable(join(srcDir, module)).some((file) => gated.has(relative(srcDir, file))))
    .map(([command]) => command)
    .sort()
  const expected = [...declared].sort()
  if (bunRuntimeCommands.join(',') !== expected.join(',')) {
    errors.push(`commands that reach Bun-only code are [${bunRuntimeCommands.join(', ')}] but src/runtime.ts BUN_RUNTIME_COMMANDS is [${expected.join(', ')}]`)
  }
  return { errors, allowed, loaded, bunRuntimeCommands }
}

/** Rewrites the relative specifiers of transpiled code to the emitted .js paths. */
export function rewriteSpecifiers(code: string, sourceFile: string): string {
  return code.replace(SPECIFIER, (whole, head: string, quote: string, specifier: string) => {
    const target = resolveSpecifier(sourceFile, specifier)
    let path = relative(dirname(sourceFile), target).replace(/\.ts$/, '.js')
    if (!path.startsWith('.')) path = `./${path}`
    return `${head}${quote}${path}${quote}`
  })
}

export async function build(root = PACKAGE_ROOT): Promise<string[]> {
  const srcDir = join(root, 'src')
  const outDir = join(root, 'dist')
  const { BUN_RUNTIME_COMMANDS } = await import(join(srcDir, 'runtime.ts'))
  const result = check(srcDir, BUN_ONLY_ALLOW_LIST, COMMAND_MODULES, BUN_RUNTIME_COMMANDS, BUN_LOADERS, NODE_LOADERS)
  if (result.errors.length > 0) throw new Error(`build check failed:\n  ${result.errors.join('\n  ')}`)
  rmSync(outDir, { recursive: true, force: true })
  const transpiler = new Bun.Transpiler({ loader: 'ts', target: 'node' })
  const written: string[] = []
  for (const file of reachable(join(srcDir, 'cli.ts'))) {
    const out = join(outDir, relative(srcDir, file)).replace(/\.ts$/, '.js')
    mkdirSync(dirname(out), { recursive: true })
    if (!file.endsWith('.ts')) {
      cpSync(file, out)
    } else {
      let code = rewriteSpecifiers(transpiler.transformSync(readFileSync(file, 'utf8')), file)
      if (relative(srcDir, file) === 'cli.ts') code = `#!/usr/bin/env node\n${code.replace(/^#!.*\n/, '')}`
      writeFileSync(out, code)
    }
    written.push(relative(root, out))
  }
  // Data the modules read at run time from their own directory.
  cpSync(join(srcDir, 'patches', 'set'), join(outDir, 'patches', 'set'), { recursive: true })
  chmodSync(join(outDir, 'cli.js'), 0o755)
  return written
}

/**
 * Copies the repository's NOTICE into the package directory, so the tarball carries it (`files` lists it). It is the
 * same file byte for byte: the attribution of the derived files, kept in one place. Not committed in the package.
 */
export function copyNotice(root = PACKAGE_ROOT): void {
  const source = join(root, '..', '..', 'NOTICE')
  if (!existsSync(source)) throw new Error(`${source} is missing: the package ships the repository's NOTICE`)
  copyFileSync(source, join(root, 'NOTICE'))
}

if (import.meta.main) {
  try {
    if (process.argv.includes('--check')) {
      const { BUN_RUNTIME_COMMANDS } = await import('../src/runtime')
      const result = check(join(PACKAGE_ROOT, 'src'), BUN_ONLY_ALLOW_LIST, COMMAND_MODULES, BUN_RUNTIME_COMMANDS, BUN_LOADERS, NODE_LOADERS)
      for (const finding of result.allowed) console.log(`allowed (temporary): src/${finding.file}:${finding.line} ${finding.what}`)
      for (const finding of result.loaded) console.log(`loads code in process (${finding.file in NODE_LOADERS ? 'NODE_LOADERS' : 'BUN_LOADERS'}): src/${finding.file}:${finding.line}`)
      if (result.errors.length > 0) throw new Error(result.errors.join('\n'))
      console.log('build check: ok')
    } else {
      const written = await build()
      console.log(`built ${written.length} modules into dist/`)
      copyNotice()
    }
  } catch (error) {
    console.error(`build: ${(error as Error).message}`)
    process.exitCode = 1
  }
}
