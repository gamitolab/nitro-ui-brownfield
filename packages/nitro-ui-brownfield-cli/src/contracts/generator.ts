import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Channel } from '../contract'
import { ContractError, type ContractProblem } from '../contract-reader'
import { sha256 } from '../hash'
import { javaScriptRuntime, spawnText } from '../spawn'

/**
 * The typed two-way contracts of a React project (the `nitro-ui-brownfield-contract` library), as `nuib` sees them.
 *
 * The convention is fixed, with no configuration: a project has contracts when `nitro-ui-brownfield-contract` resolves
 * from it, its package.json declares it (projectDeclares) and it has files named `*.contract.ts` under `src`
 * (CONTRACT_FILE_PATTERN). The library's generator is the one installed in the
 * project, never a dependency of this CLI:
 * - its `./generator` entry is loaded in process for what needs no write: the contracts and their types, the
 *   diagnostics, and every output file in memory, from which come the manifest entries and the contract key;
 * - its command (the package's `bin`) writes the files and answers `--check`, so the rules about what a run may
 *   overwrite or remove stay the generator's own.
 *
 * Where the output goes: the Nitro specs, the Swift and the Kotlin into the installed library's `generated/specs`,
 * `generated/swift` and `generated/kotlin` (the library compiles its generated native code from its own folder only),
 * the TypeScript half into `<project>/src/contracts/generated`.
 */
export const CONTRACT_PACKAGE = 'nitro-ui-brownfield-contract'

/** The contract files of a project, as the messages name them. */
export const CONTRACT_FILE_PATTERN = 'src/**/*.contract.ts'

/** Where the generated TypeScript half goes, relative to the project. */
export const CONTRACT_JS_DIRECTORY = 'src/contracts/generated'

/**
 * The one sentence `nuib package` prints for a project with contracts while the native packaging does not compile the
 * generated Swift and Kotlin into the binary. Printed from one place (commands/package.ts); the step that packages the
 * native half removes it.
 */
export const CONTRACTS_NOT_IN_BINARY_NOTICE =
  "contracts: notice: the contracts' native code is not part of the binary yet in this version of nuib. The manifest lists the contracts and the generated code is written, " +
  'but an app that links this binary cannot provide or consume them.'

/** The installed library, as the project reaches it. */
export interface ContractLibrary {
  /** `<…>/node_modules/nitro-ui-brownfield-contract`, as found from the project (a link is not followed). */
  directory: string
  /** The real directory; another one than `directory` when the package is linked (a workspace package). */
  real: string
  version: string
}

/**
 * `node_modules/<name>` found by walking up from `from`, as Node and Bun look up a bare name, without following a
 * link: the generated code refers to the library through this path, which is the same on every machine.
 */
function installedLocation(name: string, from: string): string | undefined {
  let directory = resolve(from)
  for (;;) {
    const candidate = join(directory, 'node_modules', name)
    if (existsSync(join(candidate, 'package.json'))) return candidate
    const parent = dirname(directory)
    if (parent === directory) return undefined
    directory = parent
  }
}

/**
 * The folders of the installed library that hold generated code (the generator's output and nitrogen's), as real
 * paths: what the engine key leaves out for a project with contracts (hash.ts, `EngineSpec.exclude`).
 */
export function contractEngineExclusions(library: ContractLibrary): string[] {
  return [join(library.real, 'generated'), join(library.real, 'nitrogen', 'generated')]
}

/**
 * Whether the project's package.json declares `name` where `nitro-ui prepare` (0.6.1) looks for the Nitro modules it
 * lists: `dependencies` and `optionalDependencies`, of the project's own package.json only. A library that only
 * resolves (hoisted, or a development dependency) is not listed, so neither binary would carry its module.
 */
function projectDeclares(project: string, name: string): boolean {
  const manifest = join(project, 'package.json')
  if (!existsSync(manifest)) return false
  const { dependencies, optionalDependencies } = JSON.parse(readFileSync(manifest, 'utf8')) as { dependencies?: Record<string, unknown>; optionalDependencies?: Record<string, unknown> }
  return dependencies?.[name] !== undefined || optionalDependencies?.[name] !== undefined
}

/** The contract library installed for the project (resolvable, whether declared or not), or undefined. */
export function contractLibrary(project: string): ContractLibrary | undefined {
  const directory = installedLocation(CONTRACT_PACKAGE, project)
  if (directory === undefined) return undefined
  const version = (JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as { version?: unknown }).version
  return { directory, real: realpathSync(directory), version: typeof version === 'string' ? version : 'unknown' }
}

/** The project's contract files, relative to it with `/`, sorted. `node_modules` and dot directories are not searched. */
export function contractFiles(project: string): string[] {
  const found: string[] = []
  const visit = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const path = join(directory, entry.name)
      if (entry.isDirectory()) visit(path)
      else if (entry.name.endsWith('.contract.ts')) found.push(relative(project, path).split(sep).join('/'))
    }
  }
  const sources = join(project, 'src')
  if (existsSync(sources)) visit(sources)
  return found.sort()
}

export type ContractDiscovery =
  /** No library (or one the project does not declare) and no contract file: no contracts, and nothing is said about them. */
  | { state: 'none' }
  /** The library is installed and no file matches: nothing runs, and one line says so. */
  | { state: 'no-files'; library: ContractLibrary; line: string }
  | { state: 'contracts'; library: ContractLibrary; files: string[] }

/** Contract files in a project that cannot resolve the contract library. */
export class MissingContractLibraryError extends Error {
  override name = 'MissingContractLibraryError'
}

/**
 * Applies the convention. The library counts as installed when it resolves from the project and the project declares
 * it (projectDeclares). Contract files without the library are an error that names the package to install.
 */
export function discoverContracts(project: string): ContractDiscovery {
  const resolved = contractLibrary(project)
  const library = resolved !== undefined && projectDeclares(project, CONTRACT_PACKAGE) ? resolved : undefined
  const files = contractFiles(project)
  if (library === undefined) {
    if (files.length === 0) return { state: 'none' }
    const named = `${files.slice(0, 3).join(', ')}${files.length > 3 ? `, and ${files.length - 3} more` : ''}`
    throw new MissingContractLibraryError(
      resolved === undefined
        ? `The project has contract files (${named}) but ${CONTRACT_PACKAGE} is not installed in ${project}: add ${CONTRACT_PACKAGE} to the project's dependencies and run bun install.`
        : `The project has contract files (${named}) but ${CONTRACT_PACKAGE} is not declared in ${join(project, 'package.json')}: declare it in the project's dependencies and run bun install.`,
    )
  }
  if (files.length === 0) {
    return { state: 'no-files', library, line: `contracts: ${CONTRACT_PACKAGE} ${library.version} is installed and no file matches ${CONTRACT_FILE_PATTERN}: nothing to generate` }
  }
  return { state: 'contracts', library, files }
}

/**
 * A type name the contract set declares: a contract, a named type a contract reaches, or a type the generator writes
 * for a contract (its provider, consumer and functions types).
 */
export interface ContractTypeName {
  name: string
  kind: 'contract' | 'type' | 'generated'
  /** For `generated`: the contract it is written for. */
  generatedFor?: string
  /** Relative to the project. */
  file: string
  line: number
  column: number
}

/** The four folders the generator writes, absolute. */
export interface ContractRoots {
  js: string
  specs: string
  swift: string
  kotlin: string
}

export interface ProjectContracts {
  library: ContractLibrary
  /** Relative to the project. */
  files: string[]
  roots: ContractRoots
  /** One entry per contract, sorted by name: the manifest's `contract.channels`. */
  channels: Channel[]
  /** The manifest's `toolchain.contractGenerator`: the library version and the generator's two format versions. */
  toolchain: string
  /**
   * The contract key: the library version, the generator versions and the SHA-256 of every generated spec, Swift and
   * Kotlin file, as the generator's manifest lists them. Part of both platforms' facade keys, so native code built from other generated sources is never
   * reused.
   */
  key: string
  types: ContractTypeName[]
  /** How many files the generator writes for this set, its manifest included. */
  outputs: number
}

/** The part of `nitro-ui-brownfield-contract/generator` this CLI calls; the package is not a dependency, so the shape is restated. */
interface GeneratorEntry {
  readContracts(inputs: readonly string[]): {
    model: { contracts: GeneratorNamed[]; types: GeneratorNamed[] }
    diagnostics: GeneratorDiagnostic[]
  }
  emitModule(model: unknown, roots: ContractRoots): { path: string; role: string; contents: string }[]
  formatDiagnostic(diagnostic: GeneratorDiagnostic): string
  /** The names the Swift and Kotlin emitters write per contract. */
  SWIFT: GeneratorNames
  KOTLIN: GeneratorNames
}

type GeneratorNames = Record<'consumer' | 'functions', (contract: string) => string> & Partial<Record<'providerProtocol' | 'providerInterface', (contract: string) => string>>

/** The type names the generator writes for `contract` on both platforms, sorted. */
function generatedTypeNames(generator: GeneratorEntry, contract: string): string[] {
  const names = new Set<string>()
  for (const table of [generator.SWIFT, generator.KOTLIN]) {
    for (const make of [table.providerProtocol, table.providerInterface, table.consumer, table.functions]) if (make !== undefined) names.add(make(contract))
  }
  return [...names].sort()
}

interface GeneratorNamed {
  name: string
  location: { file: string; line: number; column: number }
}

interface GeneratorDiagnostic {
  file: string
  line: number
  column: number
}

interface GeneratorManifest {
  version: { canonicalForm: number; emitter: number }
  contracts: { name: string; hash: string }[]
  /** Every file the generator writes except the manifest, relative to the manifest's folder, with its SHA-256. */
  files: { path: string; sha256: string }[]
}

function libraryFile(library: ContractLibrary, what: string, relativePath: unknown): string {
  const path = typeof relativePath === 'string' ? join(library.real, relativePath) : undefined
  if (path === undefined || !existsSync(path)) {
    throw new Error(
      `The installed ${CONTRACT_PACKAGE} (version ${library.version}, ${library.real}) has no ${what}, which this nitro-ui-brownfield-cli needs to generate the contracts. ` +
        `Install the ${CONTRACT_PACKAGE} version with the same number as nitro-ui-brownfield-cli${existsSync(join(library.real, 'src')) ? ', or build the package when it is a workspace package' : ''}.`,
    )
  }
  return path
}

function libraryPackage(library: ContractLibrary): { exports?: Record<string, { default?: unknown } | undefined>; bin?: Record<string, unknown> | string } {
  return JSON.parse(readFileSync(join(library.real, 'package.json'), 'utf8'))
}

async function loadGenerator(library: ContractLibrary): Promise<GeneratorEntry> {
  const entry = libraryFile(library, 'generator entry (./generator in its package.json exports)', libraryPackage(library).exports?.['./generator']?.default)
  return (await import(pathToFileURL(entry).href)) as GeneratorEntry
}

/** The generator command of the installed library: the file its package.json names under `bin`. */
function generatorBin(library: ContractLibrary): string {
  const bin = libraryPackage(library).bin
  return libraryFile(library, 'generator command (bin in its package.json)', typeof bin === 'string' ? bin : bin?.['nitro-ui-contract'])
}

export function contractRoots(project: string, library: ContractLibrary): ContractRoots {
  const generated = join(library.directory, 'generated')
  return { js: join(project, CONTRACT_JS_DIRECTORY), specs: join(generated, 'specs'), swift: join(generated, 'swift'), kotlin: join(generated, 'kotlin') }
}

const posix = (path: string) => path.split(sep).join('/')

/**
 * Reads the project's contracts with the installed generator and emits every output file in memory: nothing is
 * written. A contract with a diagnostic stops here with a ContractError whose lines are the generator's own
 * (`file:line:column: CODE (rule N): <rule text>. …`).
 */
export async function readProjectContracts(project: string, library: ContractLibrary, files: string[]): Promise<ProjectContracts> {
  const root = resolve(project)
  const generator = await loadGenerator(library)
  const { model, diagnostics } = generator.readContracts(files.map((file) => join(root, file)))
  const shown = (file: string) => posix(relative(root, file))
  if (diagnostics.length > 0) {
    throw new ContractError(
      diagnostics.map((diagnostic): ContractProblem => {
        const file = shown(diagnostic.file)
        const line = generator.formatDiagnostic({ ...diagnostic, file })
        const text = line.slice(`${file}:${diagnostic.line}:${diagnostic.column}: `.length)
        return { file, line: diagnostic.line, column: diagnostic.column, message: text, text }
      }),
    )
  }
  const roots = contractRoots(root, library)
  const emitted = generator.emitModule(model, roots)
  const manifestFile = emitted.find((file) => file.role === 'manifest')
  if (manifestFile === undefined) throw new Error(`The generator of ${CONTRACT_PACKAGE} ${library.version} wrote no manifest for ${files.join(', ')}`)
  const manifest = JSON.parse(manifestFile.contents) as GeneratorManifest
  // The native half only, as the generator's manifest lists it (paths relative to the manifest's folder, each with its
  // SHA-256): the specs nitrogen reads, the Swift and the Kotlin. The TypeScript half is in the bundle, and its path
  // depends on where the project is, so it stays out of the key.
  const manifestDirectory = dirname(manifestFile.path)
  const nativeRoots = [roots.specs, roots.swift, roots.kotlin]
  const isNative = (path: string) => nativeRoots.some((root) => path === root || path.startsWith(root + sep))
  const native = manifest.files
    .filter((file) => isNative(join(manifestDirectory, ...file.path.split('/'))))
    .map((file): [string, string] => [file.path, file.sha256])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const { canonicalForm, emitter } = manifest.version
  const location = (kind: ContractTypeName['kind']) => (item: GeneratorNamed): ContractTypeName => ({ name: item.name, kind, file: shown(item.location.file), line: item.location.line, column: item.location.column })
  return {
    library,
    files,
    roots,
    channels: manifest.contracts.map(({ name, hash }) => ({ name, hash })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    toolchain: `${library.version} (canonical form ${canonicalForm}, emitter ${emitter})`,
    key: sha256(JSON.stringify({ library: library.version, canonicalForm, emitter, files: native })),
    types: [
      ...model.contracts.map(location('contract')),
      ...model.types.map(location('type')),
      ...model.contracts.flatMap((contract) => generatedTypeNames(generator, contract.name).map((name) => ({ ...location('generated')(contract), name, generatedFor: contract.name }))),
    ],
    outputs: emitted.length,
  }
}

/** The generator command for this project, as it is run from the project's directory (and as `--plan` prints it). */
export function generatorCommand(contracts: ProjectContracts, check = false): string[] {
  const { roots } = contracts
  return [javaScriptRuntime(), generatorBin(contracts.library), 'generate', ...contracts.files, '--js', roots.js, '--specs', roots.specs, '--swift', roots.swift, '--kotlin', roots.kotlin, ...(check ? ['--check'] : [])]
}

const lines = (text: string) => text.split('\n').map((line) => line.trimEnd()).filter((line) => line !== '')

/** The error text of a generator run that exited with `status`: what it printed on standard error, else on standard output. */
export function generatorFailure(status: number, stdout: string, stderr: string): string {
  const printed = lines(stderr).length > 0 ? lines(stderr) : lines(stdout)
  return printed.length > 0 ? printed.join('\n') : `nitro-ui-contract generate exited with ${status}`
}

/**
 * Writes the generated code with the library's command and returns the lines it printed. When the command refuses
 * (a generated file was edited by hand and would be lost, a path it cannot write), the error is what it printed,
 * unchanged.
 */
export async function generateContracts(project: string, contracts: ProjectContracts): Promise<string[]> {
  const { status, stdout, stderr } = await spawnText(generatorCommand(contracts), { cwd: resolve(project) })
  if (status !== 0) throw new Error(generatorFailure(status, stdout, stderr))
  return lines(stdout)
}

/**
 * The generator's `--check`: writes nothing. Returns an empty list when the generated code on disk is what the
 * contracts give, else the lines the command printed (each file that is missing, stale or left over).
 */
export async function staleContractOutput(project: string, contracts: ProjectContracts): Promise<string[]> {
  const { status, stdout, stderr } = await spawnText(generatorCommand(contracts, true), { cwd: resolve(project) })
  if (status === 0) return []
  return generatorFailure(status, stdout, stderr).split('\n')
}

/** The finding of `nuib check` and `nuib package --plan` when the generated code on disk is not up to date. */
export const CONTRACTS_NOT_UP_TO_DATE = 'contracts are not up to date'
