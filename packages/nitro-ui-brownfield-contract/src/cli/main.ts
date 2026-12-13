/**
 * The generator command: `nitro-ui-contract generate <contract files or patterns> --js <dir> --specs <dir>
 * --swift <dir> --kotlin <dir> [--manifest <file>] [--check]`. `run` is the whole command with its I/O injected, so
 * tests call it in process; `bin.ts` wires it to the process.
 */
import { existsSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { formatDiagnostic } from '../generator/diagnostics'
import { emitModule, manifestFiles, manifestPath, type EmittedFile, type Manifest, type OutputRoots } from '../generator/emit'
import { GENERATOR_BIN } from '../generator/emit/names'
import { readContracts } from '../generator/reader'

export interface Io {
  cwd: string
  stdout: (line: string) => void
  stderr: (line: string) => void
}

export const USAGE = `Usage: ${GENERATOR_BIN} generate <contract files or patterns...> --js <dir> --specs <dir> --swift <dir> --kotlin <dir> [--manifest <file>] [--check]

Reads the contracts in the given files (patterns such as 'src/**/*.contract.ts' are expanded), checks them, and
writes the generated code. Nothing is written when any contract has a diagnostic.

Options:
  --js <dir>         the generated TypeScript half, one <file>.generated.ts per contract file
  --specs <dir>      the Nitro specs (*.nitro.ts): the src folder of the Nitro module the generated code lives in
  --swift <dir>      Swift: facade/ (what the app imports) and core/ (adapters to nitrogen's code)
  --kotlin <dir>     Kotlin: facade/ (what the app imports) and core/ (adapters to nitrogen's code)
  --manifest <file>  the list of written files with their hashes (default <specs>/${GENERATOR_BIN}.manifest.json)
  --check            write nothing; exit 1 when the output on disk is missing, stale or left over
  --help             print this text

Exit codes: 0 done or up to date, 1 diagnostics or stale output, 2 usage error.
A second run with the same inputs writes nothing. Files of a contract that is gone are removed, and only files the
previous manifest lists.`

interface Options {
  inputs: string[]
  roots: Partial<OutputRoots>
  check: boolean
  help: boolean
}

class UsageError extends Error {}

function parse(args: readonly string[]): Options {
  const options: Options = { inputs: [], roots: {}, check: false, help: false }
  const rest = [...args]
  if (rest[0] === 'generate') rest.shift()
  else if (!rest.includes('--help')) throw new UsageError(rest.length === 0 ? 'no command given' : `unknown command "${rest[0]}"; the command is "generate"`)
  const valueOf = (option: string) => {
    const value = rest.shift()
    if (value === undefined || value.startsWith('--')) throw new UsageError(`${option} needs a value`)
    return value
  }
  while (rest.length > 0) {
    const arg = rest.shift()!
    switch (arg) {
      case '--js':
      case '--specs':
      case '--swift':
      case '--kotlin':
      case '--manifest':
        options.roots[arg.slice(2) as keyof OutputRoots] = valueOf(arg)
        break
      case '--check':
        options.check = true
        break
      case '--help':
        options.help = true
        break
      default:
        if (arg.startsWith('--')) throw new UsageError(`unknown option ${arg}`)
        options.inputs.push(arg)
    }
  }
  return options
}

/** Expands patterns relative to `cwd`; returns absolute paths, sorted and without duplicates. */
function expand(inputs: readonly string[], cwd: string): string[] {
  const files = new Set<string>()
  for (const input of inputs) {
    const matches = /[*?[{]/.test(input) ? globSync(input, { cwd }).map((p) => resolve(cwd, p)) : existsSync(resolve(cwd, input)) ? [resolve(cwd, input)] : []
    if (matches.length === 0) throw new UsageError(`no file matches ${input}`)
    for (const m of matches) files.add(m)
  }
  return [...files].sort()
}

const show = (cwd: string, path: string) => relative(cwd, path).split(sep).join('/')

function previousFiles(path: string): string[] {
  if (!existsSync(path)) return []
  try {
    return manifestFiles(JSON.parse(readFileSync(path, 'utf8')) as Manifest, path)
  } catch {
    return []
  }
}

export function run(args: readonly string[], io: Io): number {
  let options: Options
  let inputs: string[]
  let roots: OutputRoots
  try {
    options = parse(args)
    if (options.help) {
      io.stdout(USAGE)
      return 0
    }
    const missing = (['js', 'specs', 'swift', 'kotlin'] as const).filter((k) => options.roots[k] === undefined)
    if (missing.length > 0) throw new UsageError(`missing ${missing.map((k) => `--${k}`).join(', ')}`)
    if (options.inputs.length === 0) throw new UsageError('no contract file given')
    inputs = expand(options.inputs, io.cwd)
    roots = {
      js: resolve(io.cwd, options.roots.js!),
      specs: resolve(io.cwd, options.roots.specs!),
      swift: resolve(io.cwd, options.roots.swift!),
      kotlin: resolve(io.cwd, options.roots.kotlin!),
      ...(options.roots.manifest === undefined ? {} : { manifest: resolve(io.cwd, options.roots.manifest) }),
    }
  } catch (error) {
    if (!(error instanceof UsageError)) throw error
    io.stderr(`${GENERATOR_BIN}: ${error.message}`)
    io.stderr(`Run ${GENERATOR_BIN} --help for the usage.`)
    return 2
  }

  const { model, diagnostics } = readContracts(inputs)
  if (diagnostics.length > 0) {
    for (const d of diagnostics) io.stderr(formatDiagnostic({ ...d, file: show(io.cwd, d.file) }))
    io.stderr(`${GENERATOR_BIN}: ${diagnostics.length} diagnostic${diagnostics.length === 1 ? '' : 's'}; nothing written`)
    return 1
  }

  let files: EmittedFile[]
  try {
    files = emitModule(model, roots)
  } catch (error) {
    io.stderr(`${GENERATOR_BIN}: ${error instanceof Error ? error.message : String(error)}; nothing written`)
    return 1
  }

  const changed = files.filter((f) => !existsSync(f.path) || readFileSync(f.path, 'utf8') !== f.contents)
  const produced = new Set(files.map((f) => f.path))
  // Only files the previous manifest lists, and only inside the output folders, are ever removed.
  const inside = (path: string) => [roots.js, roots.specs, roots.swift, roots.kotlin].some((root) => !relative(root, path).startsWith('..') && !isAbsolute(relative(root, path)))
  const leftOver = previousFiles(manifestPath(roots)).filter((p) => !produced.has(p) && inside(p) && existsSync(p))

  if (options.check) {
    if (changed.length === 0 && leftOver.length === 0) {
      io.stdout(`${GENERATOR_BIN}: ${files.length} files up to date`)
      return 0
    }
    for (const f of changed) io.stderr(`${existsSync(f.path) ? 'stale' : 'missing'}: ${show(io.cwd, f.path)}`)
    for (const p of leftOver) io.stderr(`left over: ${show(io.cwd, p)}`)
    io.stderr(`${GENERATOR_BIN}: output is out of date; run without --check`)
    return 1
  }

  if (changed.length === 0 && leftOver.length === 0) {
    io.stdout(`${GENERATOR_BIN}: ${files.length} files up to date, nothing written`)
    return 0
  }
  for (const f of changed) {
    mkdirSync(dirname(f.path), { recursive: true })
    writeFileSync(f.path, f.contents)
  }
  for (const p of leftOver) rmSync(p)
  io.stdout(`${GENERATOR_BIN}: wrote ${changed.length} files${leftOver.length > 0 ? `, removed ${leftOver.length} files` : ''}`)
  return 0
}
