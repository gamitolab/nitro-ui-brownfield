import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { type CheckReport, CONTRACT_PROBLEM_KEYS, EXIT, formatCheckReport, normalizeChange, SIZE_ENTRY_KEYS, TYPE_ERROR_KEYS, withNulls } from '../check/report'
import { type Change, diffContracts, diffPackaging } from '../check/diff'
import { DEFAULT_PREVIOUS_SOURCES, fileSource, findPrevious, type PreviousManifestSource } from '../check/manifest'
import { type Manifest, ManifestError, ManifestSchemaError, readManifestFile } from '../manifest'
import { compareSizes, parseThreshold, type SizeCheck, type Threshold } from '../check/size'
import { runTypeCheck, type TypeCheck } from '../check/types'
import { checkVersion, requiredLevel } from '../check/version'
import { readBrownfieldConfig } from '../config'
import { CONTRACT_SCHEMA, type Contract, contractHash } from '../contract'
import { ContractError, type ContractProblem } from '../contract-reader'
import { CONTRACTS_NOT_UP_TO_DATE, MissingContractLibraryError, type ProjectContracts, staleContractOutput } from '../contracts/generator'
import { readProjectContract } from '../contracts/read'
import { installedNitroUIVersion } from '../project'
import { registrySource } from '../publish/registry'

export { EXIT, formatCheckReport }

export const usage = `nuib check [options]

Checks the React project in the current directory (or --project) on every pull request, without building native
code and without a device:
  types     the project's own TypeScript: tsc --noEmit -p tsconfig.json (skipped when there is no tsconfig.json)
  contract  every registerSurface call and its props; every prop that does not fit in JSON, with file and line.
            With contracts (*.contract.ts under src and nitro-ui-brownfield-contract installed): the generator's
            diagnostics and the names that collide. Generated code on disk that is not up to date is a notice on
            stderr, not a failure
  diff      the contract against the previous manifest, each difference classified (see docs/check.md); a contract
            that changed or was removed is breaking, a new one is additive
  version   the version proposed from the diff against brownfield.version: fails when the contract breaks
            without a major bump (0.x: without a minor bump)
  size      sizes per layer and slice/ABI of the packaged manifest (from nuib package) against the previous one

Options:
  --against <manifest.json>     the previous manifest; overrides the registry
  --registry <dir>              the local registry of nuib publish (default: brownfield.registry): the previous
                                manifest is that of the highest published version not newer than brownfield.version
                                (the configured version itself once it is published). With neither, every surface is new
  --manifest <manifest.json>    the current packaged manifest for sizes and engine hashes
                                (default: <project>/.nuib/out/manifest.json when it exists)
  --max-size-increase <limit>   fail when a shipped figure grows more: bytes, KB, MB (1024-based) or a percentage
  --json                        print one JSON document (schema nuib.check/1) instead of the report
  --project <dir>               the React project (default: the current directory)
  -h, --help                    this text

Exit codes: 0 ok (warnings allowed); 1 usage or configuration error; otherwise the sum of the failing checks:
  4 types, 8 contract, 16 version policy, 32 size threshold.`

export interface CheckOptions {
  project: string
  against?: string
  registry?: string
  manifest?: string
  maxSizeIncrease?: Threshold
  json: boolean
}

export function parseCheckArguments(args: string[], cwd: string): CheckOptions | 'help' {
  const options: CheckOptions = { project: cwd, json: false }
  for (let index = 0; index < args.length; index++) {
    const argument = args[index]!
    const value = () => {
      const next = args[++index]
      if (next === undefined || next.startsWith('--')) throw new Error(`${argument} needs a value`)
      return next
    }
    switch (argument) {
      case '-h':
      case '--help':
        return 'help'
      case '--against':
        options.against = resolve(cwd, value())
        break
      case '--registry':
        options.registry = resolve(cwd, value())
        break
      case '--manifest':
        options.manifest = resolve(cwd, value())
        break
      case '--max-size-increase':
        options.maxSizeIncrease = parseThreshold(value())
        break
      case '--json':
        options.json = true
        break
      case '--project':
        options.project = resolve(cwd, value())
        break
      default:
        throw new Error(`Unknown option "${argument}". Run nuib check --help.`)
    }
  }
  return options
}

export interface CheckDependencies {
  typeCheck: (project: string) => Promise<TypeCheck>
  /**
   * Where the previous manifest comes from when neither --against nor --registry is given. Default: the registry of
   * brownfield.registry when the key has one, else none (DEFAULT_PREVIOUS_SOURCES).
   */
  sources: PreviousManifestSource[] | undefined
  /** The Nitro UI version installed in the project; undefined when it cannot be read. */
  nitroUIVersion: string | undefined
  /** A line for the reader that is not part of the report (text or JSON). Default: standard error. */
  notice: (line: string) => void
}

async function installedNitroUI(project: string): Promise<string | undefined> {
  try {
    return await installedNitroUIVersion(project)
  } catch {
    return undefined
  }
}

async function defaultDependencies(project: string): Promise<CheckDependencies> {
  return { typeCheck: (directory) => runTypeCheck(directory), sources: undefined, nitroUIVersion: await installedNitroUI(project), notice: (line) => console.error(line) }
}

function compareEngine(previous: Manifest, current: Manifest | undefined, nitroUIVersion: string | undefined): CheckReport['engine'] {
  const notice = 'the engine changed: the version follows the contract, as for any other change; check the size of the binary, which an engine change can move'
  const comparable = current !== undefined && current.artifact.name === previous.artifact.name && current.artifact.variant === previous.artifact.variant
  if (comparable) {
    const details: string[] = []
    let compared = 0
    for (const platform of ['ios', 'android'] as const) {
      const before = previous.hashes[platform]?.engine
      const after = current.hashes[platform]?.engine
      if (before === undefined || after === undefined) continue
      compared++
      if (before !== after) details.push(`${platform} engine ${before.slice(0, 12)} → ${after.slice(0, 12)}`)
    }
    if (compared > 0) return details.length > 0 ? { status: 'changed', basis: 'engine-hash', details, notice } : { status: 'same', basis: 'engine-hash', details: [], notice: null }
  }
  if (previous.nitroUIVersion !== undefined && nitroUIVersion !== undefined) {
    if (previous.nitroUIVersion !== nitroUIVersion) {
      return { status: 'changed', basis: 'nitro-ui-version', details: [`Nitro UI ${previous.nitroUIVersion} → ${nitroUIVersion}`], notice }
    }
    return {
      status: 'same',
      basis: 'nitro-ui-version',
      details: ['same Nitro UI version; native module changes are only seen in the engine hash of a packaged manifest'],
      notice: null,
    }
  }
  return { status: 'unknown', basis: null, details: ['no packaged manifest with engine hashes and no Nitro UI version to compare'], notice: null }
}

/** The notice for generated contract code that is not what the contracts give: the files the generator names, and what writes them. */
function notUpToDate(stale: string[]): string {
  const files = stale.filter((line) => /^(missing|stale|left over): /.test(line))
  const listed = files.length > 0 ? files : stale
  const shown = listed.slice(0, 4).join('; ') + (listed.length > 4 ? `; and ${listed.length - 4} more` : '')
  return `nuib check: ${CONTRACTS_NOT_UP_TO_DATE}: the generated code on disk is not what the contract files give (${shown}). nuib package writes it; nuib check writes nothing`
}

export async function runCheck(options: CheckOptions, dependencies?: Partial<CheckDependencies>): Promise<CheckReport> {
  const project = options.project
  const deps = { ...(await defaultDependencies(project)), ...dependencies }
  const config = await readBrownfieldConfig(project, [])

  const types = await deps.typeCheck(project)

  let contract: Contract | undefined
  let problems: ContractProblem[] = []
  let contracts: ProjectContracts | undefined
  try {
    ;({ contract, contracts } = await readProjectContract(project, config.name))
  } catch (error) {
    // A missing contract library is a problem of the contract check like any other, so --json still prints a report.
    if (error instanceof MissingContractLibraryError) problems = [{ message: error.message }]
    else if (error instanceof ContractError) problems = error.located
    else throw error
  }
  // nuib check writes nothing. Generated contract code that is missing or stale on disk (always so on a fresh checkout,
  // before nuib package) is a notice, not a finding: the hashes, the diff and the version come from the contract files.
  if (contracts !== undefined) {
    const stale = await staleContractOutput(project, contracts)
    if (stale.length > 0) deps.notice(notUpToDate(stale))
  }
  const contractFailed = contract === undefined || problems.length > 0
  const hash = contract === undefined ? null : contractHash(contract)

  const sources =
    options.against !== undefined
      ? [fileSource(options.against)]
      : options.registry !== undefined
        ? [registrySource(options.registry)]
        : (deps.sources ?? (config.registry !== undefined ? [registrySource(resolve(project, config.registry))] : DEFAULT_PREVIOUS_SOURCES))
  const previous = await findPrevious(sources, project, config)
  const currentPath = options.manifest ?? join(project, '.nuib', 'out', 'manifest.json')
  // An explicit --manifest must be readable; the default one is only a convenience, so a bad one skips size. A manifest
  // in another format is refused either way: it has to be packaged again.
  let current: Manifest | undefined
  let currentProblem: string | undefined
  if (options.manifest !== undefined) current = await readManifestFile(currentPath)
  else if (existsSync(currentPath)) {
    try {
      current = await readManifestFile(currentPath)
    } catch (error) {
      if (!(error instanceof ManifestError) || error instanceof ManifestSchemaError) throw error
      currentProblem = error.message
    }
  }

  let diff: CheckReport['diff']
  let version: CheckReport['version']
  let engine: CheckReport['engine']
  let size: SizeCheck
  if (contract === undefined) {
    diff = { status: 'skipped', level: null, changes: [], notes: ['not compared: the contract could not be read'] }
  } else if (previous === undefined) {
    const changes = diffContracts({ schema: CONTRACT_SCHEMA, surfaces: [], channels: [] }, contract)
    diff = { status: 'no-previous', level: null, changes: changes.map(normalizeChange), notes: ['no previous manifest: every surface is new'] }
  } else {
    const { manifest } = previous
    const packaging = diffPackaging(
      {
        name: manifest.artifact.name,
        ios: manifest.platforms.ios,
        android: manifest.platforms.android === undefined ? undefined : { minSdk: manifest.platforms.android.minSdk, coordinate: manifest.platforms.android.coordinate },
      },
      config,
    )
    const changes: Change[] = [...packaging, ...diffContracts(manifest.contract, contract)]
    diff = { status: 'compared', level: requiredLevel(changes), changes: changes.map(normalizeChange), notes: changes.length === 0 ? ['no contract change: internal only'] : [] }
  }

  if (previous === undefined) {
    version = { status: 'skipped', previous: null, configured: config.version, level: null, proposed: null, actual: null, messages: [`no previous manifest: ${config.version} is the first version; the version policy is not checked`] }
    engine = { status: 'unknown', basis: null, details: ['no previous manifest'], notice: null }
    size = { status: 'skipped', entries: [], notes: ['size not compared: no previous manifest'] }
  } else {
    version =
      diff.level === null
        ? { status: 'skipped', previous: previous.manifest.artifact.version, configured: config.version, level: null, proposed: null, actual: null, messages: ['not checked: the contract could not be read'] }
        : checkVersion({ previous: previous.manifest.artifact.version, configured: config.version, level: diff.level })
    engine = compareEngine(previous.manifest, current, deps.nitroUIVersion)
    size =
      currentProblem === undefined
        ? compareSizes(previous.manifest, current, hash ?? current?.hashes.contract ?? '', options.maxSizeIncrease)
        : { status: 'skipped', threshold: options.maxSizeIncrease, entries: [], notes: [`size not checked: ${currentProblem}`] }
    if (engine.status === 'changed' && size.status === 'skipped') engine.details.push('size not checked: package first to see the size difference')
  }

  const failures: CheckReport['failures'] = []
  if (types.status === 'failed') failures.push('types')
  if (contractFailed) failures.push('contract')
  if (version.status === 'failed') failures.push('version')
  if (size.status === 'failed') failures.push('size')
  const exitCode = failures.reduce((sum, failure) => sum + EXIT[failure], 0)

  return {
    schema: 'nuib.check/1',
    project,
    artifact: { name: config.name, version: config.version },
    status: failures.length === 0 ? 'ok' : 'failed',
    exitCode,
    failures,
    types: { status: types.status, command: types.command ?? null, errors: types.errors.map((error) => withNulls(error, TYPE_ERROR_KEYS)), note: types.note ?? null },
    contract: { status: contractFailed ? 'failed' : 'ok', hash, surfaces: contract?.surfaces.map((surface) => surface.name) ?? [], errors: problems.map((problem) => withNulls(problem, CONTRACT_PROBLEM_KEYS)) },
    previous:
      previous === undefined
        ? null
        : { source: previous.source, name: previous.manifest.artifact.name, version: previous.manifest.artifact.version, variant: previous.manifest.artifact.variant, schema: previous.manifest.schema },
    diff,
    engine,
    version,
    size: { status: size.status, threshold: size.threshold ?? null, entries: size.entries.map((item) => withNulls(item, SIZE_ENTRY_KEYS)), notes: size.notes },
  }
}

/** Runs the check and prints the report (or JSON); returns the exit code. */
export async function checkCommand(options: CheckOptions, print: (text: string) => void = console.log): Promise<number> {
  const report = await runCheck(options)
  print(options.json ? JSON.stringify(report, null, 2) : formatCheckReport(report))
  return report.exitCode
}
