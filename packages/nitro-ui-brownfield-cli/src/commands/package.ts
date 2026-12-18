import { existsSync } from 'node:fs'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { packageAndroid, planAndroid } from '../android'
import { formatReport, ignoreItself, type LayerReport, writeJson } from '../cache'
import { DEFAULT_DEV_PORT, type Platform, readBrownfieldConfig } from '../config'
import { contractHash } from '../contract'
import { CONTRACT_PACKAGE, contractEngineExclusions, CONTRACTS_NOT_UP_TO_DATE, discoverContracts, generateContracts, generatorCommand, type ProjectContracts, staleContractOutput } from '../contracts/generator'
import { readProjectContract } from '../contracts/read'
import { type Slice, packageIOS, planIOS } from '../ios'
import { buildManifest, MANIFEST_SCHEMA, type ManifestInput } from '../manifest'
import { linkRefusal } from '../links'
import { checkPackagedArtifacts, leakForbidList } from '../platform/leaks'
import { hashArtifacts, promoteStaged, STAGING_DIRECTORY } from '../packaged'
import { BUILTIN_MODULES, type Context, installedNitroUIVersion, packageDirectory, packageVersion, prepare } from '../project'
import { bunExecutable } from '../spawn'
import { cliVersion, macOSRefusal } from '../runtime'
import { run } from '../process'
import { checkVariantPlatforms, defaultOutDirectory, devServerUrl, parseVariant, type Variant } from '../variant'

export const usage = `nuib package [options]

Packages the React project in the current directory (or --project) as one binary dependency per platform:
  iOS      <out>/ios/<name>/: a SwiftPM package whose binaryTarget is <name>.xcframework (module <name>)
  Android  <out>/android/maven/: a file:// Maven repository with the release AAR and its POM
  both     <out>/manifest.json (schema ${MANIFEST_SCHEMA}), written last; it records the SHA-256 of every packaged file
  symbols  <out>/symbols/: beside the artifact, never inside it. The packaged binaries are stripped; here are a dSYM
           per iOS slice, the unstripped .so files per Android ABI and the source map of the app bytecode, tied to
           the binaries by the UUIDs and build ids in the manifest (see docs/publish.md)
Each platform is built in <out>/.nuib-staging/ and moved into place only after its checks and leak barrier passed,
and after a scan of the artifact and its symbols for build-machine paths (home and temporary directories, the
project's path, and the substrings in ARTIFACT_LEAK_FORBID): the release variant fails on one, dev warns;
the previous manifest is removed first, so a failed run leaves nothing nuib publish accepts.
It reads the TypeScript contract (every registerSurface call and its props type) and generates the typed facade
(one Swift and Kotlin type per surface, the entry type <name> with start and surfaces) into the artifact.
Contracts: when ${CONTRACT_PACKAGE} is installed and declared in the project's dependencies and the project has
files named *.contract.ts under src, the library's generator runs first, before nitro-ui prepare and any build: a
diagnostic or a name that collides with a surface, the entry type, the base API or a word the iOS facade barrier
refuses stops the run. The manifest lists each contract with its hash, and both binaries carry the contract library
and the generated code (iOS: in the one public module; Android: in the AAR). Without contract files, neither binary
carries anything of the library.
Configuration: the "brownfield" key of the project's package.json (see the README).
The release variant is refused while <project>/.nuib/links.json records a link (nuib link, or one a nuib dev
ios|android left behind): a linked app builds from this machine's artifact. Clear it with nuib unlink <app>.

Options:
  --platform ios|android|all   what to package (default: every platform the brownfield key configures)
  --variant release|dev        release (default): the app's normal dependency, never contacts a server.
                               dev: the same artifact and API plus the development runtime (dev-server pairing,
                               Fast Refresh, reload, developer menu). It records http://localhost:<dev.port> (8081
                               by default) and tries that dev server at launch; without an answer it starts from the
                               embedded release content.
  --out <dir>                  output directory (default: <project>/.nuib/out, or <project>/.nuib/out-dev for dev). An
                               existing directory must be empty or one nuib package created (it holds a .nuib-out
                               marker), because nuib package replaces fixed paths inside it
  --cache-dir <dir>            engine, framework and content caches (default: <project>/.nuib/cache)
  --project <dir>              the React project (default: the current directory)
  --ios-slices <list>          simulator,device (default: both)
  --android-abis <list>        Android ABIs (default: arm64-v8a)
  --ios-no-export-list         export every symbol of the iOS binary (diagnostics only)
  --plan                       print, as JSON on stdout, what the run would use and stop: the resolved tools (the
                               Gradle wrapper, the library's scripts, nitro-ui-cli), the source directories, the
                               Gradle and xcodebuild command lines with their environment, and the output and cache
                               locations. It runs nitro-ui prepare (as the run does) and package-android.sh in its
                               print-only mode; it builds nothing and writes nothing under --out. For a project with
                               contracts it also prints, on stderr, the generator command and whether the generated
                               code on disk is up to date; it does not write it
  -h, --help                   this text`

export interface PackageOptions {
  platform?: 'ios' | 'android' | 'all'
  out?: string
  cacheDir?: string
  project: string
  iosSlices: Slice[]
  androidAbis: string[]
  iosExportList: boolean
  variant: Variant
  /** Internal (nuib link): package the release variant although a link is recorded (refused otherwise). */
  allowLinks?: boolean
  /** Internal (nuib dev): the dev server URL the dev variant records, instead of http://localhost:<dev.port>. */
  devServerUrl?: string
  /** Internal (nuib link): the command named when this system cannot build for iOS (default: nuib package). */
  command?: string
  /** --plan: print what the run would use, build nothing. */
  plan?: boolean
}

/** The platform steps; tests replace them. */
export interface PackageSteps {
  ios: typeof packageIOS
  android: typeof packageAndroid
  /**
   * The system the real steps run on, checked against the iOS step's need for macOS. Absent when a test's
   * stand-in steps replace them: stand-ins run anywhere.
   */
  system?: string
}

const REAL_STEPS: PackageSteps = { ios: packageIOS, android: packageAndroid, system: process.platform }

export function parsePackageArguments(args: string[], cwd: string): PackageOptions | 'help' {
  const options: PackageOptions = { project: cwd, iosSlices: ['simulator', 'device'], androidAbis: ['arm64-v8a'], iosExportList: true, variant: 'release' }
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
      case '--platform': {
        const platform = value()
        if (platform !== 'ios' && platform !== 'android' && platform !== 'all') throw new Error(`--platform must be ios, android or all, got "${platform}"`)
        options.platform = platform
        break
      }
      case '--variant':
        options.variant = parseVariant(value())
        break
      case '--out':
        options.out = resolve(cwd, value())
        break
      case '--cache-dir':
        options.cacheDir = resolve(cwd, value())
        break
      case '--project':
        options.project = resolve(cwd, value())
        break
      case '--ios-slices': {
        const slices = value().split(',')
        for (const slice of slices) if (slice !== 'simulator' && slice !== 'device') throw new Error(`--ios-slices takes simulator and device, got "${slice}"`)
        options.iosSlices = slices as Slice[]
        break
      }
      case '--android-abis':
        options.androidAbis = value().split(',')
        break
      case '--ios-no-export-list':
        options.iosExportList = false
        break
      case '--plan':
        options.plan = true
        break
      default:
        throw new Error(`Unknown option "${argument}". Run nuib package --help.`)
    }
  }
  return options
}

/** The file `nuib package` writes into every output directory it uses; see [claimOutDirectory]. */
export const OUT_MARKER = '.nuib-out'

/**
 * Refuses an output directory `nuib package` did not create: it replaces `ios/<name>`, `android/maven` and
 * `symbols/*` inside it, so a directory such as the native app's must not be taken by mistake. Accepted: a missing or
 * empty directory, one with the marker, and any directory under `<project>/.nuib/` (nuib's own: the default outputs and
 * the viewer's, including those written before the marker existed). The marker is written before anything is removed.
 */
export async function claimOutDirectory(out: string, project: string): Promise<void> {
  const own = resolve(out).startsWith(`${resolve(project, '.nuib')}/`)
  if (existsSync(out) && !own && !existsSync(join(out, OUT_MARKER)) && (await readdir(out)).length > 0) {
    throw new Error(`${out} is not empty and nuib package did not create it (no ${OUT_MARKER} marker): pass an empty or new directory to --out.`)
  }
  await mkdir(out, { recursive: true })
  if (!existsSync(join(out, OUT_MARKER))) await writeFile(join(out, OUT_MARKER), '# Written by nuib package: this directory is its output; nuib package replaces paths inside it.\n')
}

function workspaceRoot(project: string): string {
  let directory = project
  while (dirname(directory) !== directory) {
    if (existsSync(join(directory, 'bun.lock'))) return directory
    directory = dirname(directory)
  }
  return project
}

/** What a run resolves before it changes anything: the project, its platforms, the output and the platform context. */
/** The platforms a run packages: `--platform`, else every platform the brownfield key configures. */
export async function packagePlatforms(options: Pick<PackageOptions, 'project' | 'platform'>) {
  const requested: Platform[] = options.platform === undefined ? [] : options.platform === 'all' ? ['ios', 'android'] : [options.platform]
  const config = await readBrownfieldConfig(options.project, requested)
  const platforms: Platform[] = requested.length > 0 ? requested : (['ios', 'android'] as const).filter((platform) => config[platform] !== undefined)
  if (platforms.length === 0) throw new Error('The brownfield key configures no platform: add an "ios" or "android" section.')
  return { config, platforms }
}

async function resolveRun(options: PackageOptions, log: (line: string) => void, system: string | undefined) {
  const project = options.project
  const { config, platforms } = await packagePlatforms(options)
  const variant = options.variant ?? 'release'
  checkVariantPlatforms(variant, platforms)
  if (variant === 'release' && options.allowLinks !== true) {
    const refusal = await linkRefusal(project, 'nuib package --variant release')
    if (refusal !== undefined) throw new Error(refusal)
  }
  const nuib = join(project, '.nuib')
  const out = options.out ?? defaultOutDirectory(project, variant)
  const cache = options.cacheDir ?? join(nuib, 'cache')
  if (resolve(cache).startsWith(`${resolve(out)}/`) || resolve(cache) === resolve(out)) throw new Error('--cache-dir must be outside --out')
  // The machine last: every refusal above is about the project and reads the same on every system.
  if (system !== undefined) {
    const command = options.command ?? 'nuib package'
    const refusal = macOSRefusal(command, platforms, config.android === undefined ? undefined : `${command} --platform android`, system)
    if (refusal !== undefined) throw new Error(refusal)
  }
  // Nitro UI packages come from the project, by Node's lookup of a bare name: never by a path between packages.
  const cliDirectory = packageDirectory('nitro-ui-cli', project)
  const context: Context = {
    project,
    config,
    out,
    cache,
    library: packageDirectory('nitro-ui-brownfield', project),
    cli: join(cliDirectory, 'src/cli.ts'),
    bun: bunExecutable(),
    normalize: [workspaceRoot(project), homedir()],
    log,
  }
  if (variant === 'dev') context.devServer = options.devServerUrl ?? devServerUrl(config.dev?.port ?? DEFAULT_DEV_PORT)
  return { project, config, platforms, variant, nuib, out, cache, cliDirectory, context }
}

/** What the platform steps take from the project's contracts: the key for the facade keys, the folders the engine key skips. */
const contractsContext = (contracts: ProjectContracts): NonNullable<Context['contracts']> => ({ key: contracts.key, engineExclusions: contractEngineExclusions(contracts.library), library: contracts.library.real })

const contractsSummary = (contracts: ProjectContracts) =>
  `contracts: ${contracts.channels.length} (${contracts.channels.map((channel) => channel.name).join(', ')}) from ${contracts.files.join(', ')}, ${CONTRACT_PACKAGE} ${contracts.library.version}, key ${contracts.key.slice(0, 16)}`

/**
 * The contracts part of `nuib package --plan`, undefined for a project without contracts: the contracts are read and
 * their names cross-checked as the run does, and the generator's check mode says whether the generated code on disk
 * is current. Nothing is written; code that is not up to date is a finding printed on the log (stderr), not a failure,
 * and the plan JSON keeps its keys. What the platform steps take from the contracts is returned.
 */
export async function planContracts(project: string, artifact: string, log: (line: string) => void): Promise<Context['contracts']> {
  const discovery = discoverContracts(project)
  if (discovery.state === 'no-files') log(discovery.line)
  if (discovery.state !== 'contracts') return undefined
  const contracts = (await readProjectContract(project, artifact)).contracts!
  const stale = await staleContractOutput(project, contracts)
  log(contractsSummary(contracts))
  log(`contracts: nuib package runs ${generatorCommand(contracts).join(' ')} (in ${resolve(project)})`)
  if (stale.length === 0) log('contracts: the generated code on disk is up to date')
  else log(`contracts: ${CONTRACTS_NOT_UP_TO_DATE}; nuib package generates them, --plan does not:\n${stale.map((line) => `  ${line}`).join('\n')}`)
  return contractsContext(contracts)
}

/**
 * `nuib package --plan`: the resolved tools, sources, commands and outputs of a run, as one JSON document, without
 * building. Runs nitro-ui prepare (the platform steps read what it writes) and package-android.sh with PLAN=1.
 */
export async function packagePlan(options: PackageOptions, log: (line: string) => void = console.error, system: string | undefined = process.platform) {
  const { project, config, platforms, variant, nuib, out, cache, cliDirectory, context } = await resolveRun(options, log, system)
  const staging = join(out, STAGING_DIRECTORY)
  const staged = (platform: Platform): Context => ({ ...context, out: join(staging, platform) })
  // The prepare log goes to the cache, which keeps git out of .nuib as a real run does.
  if (options.out === undefined || options.cacheDir === undefined) await ignoreItself(nuib)
  // Contracts: read and checked as the run does, but nothing is generated.
  const planned = await planContracts(project, config.name, log)
  if (planned !== undefined) context.contracts = planned
  await prepare(context, join(cache, 'logs/plan/prepare.log'))
  const plan: Record<string, unknown> = {
    schema: 'nuib.package-plan/1',
    project: resolve(project),
    workspace: context.normalize[0],
    name: config.name,
    variant,
    platforms,
    out,
    staging,
    cache,
    manifest: join(out, 'manifest.json'),
    tools: { bun: context.bun, nuib: join(import.meta.dirname, '..', '..'), nitroUICli: context.cli, library: context.library },
    packages: Object.fromEntries(
      ['nitro-ui-cli', 'nitro-ui-brownfield', 'nitro-ui-runtime', 'nitro-ui-bundler', 'nitro-hermes', ...BUILTIN_MODULES.map((module) => module.package)].map((name) => [
        name,
        name === 'nitro-ui-cli' ? cliDirectory : name === 'nitro-ui-brownfield' ? context.library : packageDirectory(name, cliDirectory),
      ]),
    ),
    prepare: { command: [context.bun, context.cli, 'prepare'], cwd: project },
  }
  if (platforms.includes('ios')) plan.ios = await planIOS(staged('ios'), options.iosSlices, options.iosExportList, variant)
  if (platforms.includes('android')) plan.android = await planAndroid(staged('android'), options.androidAbis, variant)
  return plan
}

export async function packageCommand(options: PackageOptions, log: (line: string) => void = console.log, steps: PackageSteps = REAL_STEPS) {
  const started = performance.now()
  const { project, config, platforms, variant, nuib, out, cache, cliDirectory, context } = await resolveRun(options, log, steps.system)
  if (options.out === undefined || options.cacheDir === undefined) await ignoreItself(nuib)
  await claimOutDirectory(out, project)
  await mkdir(cache, { recursive: true })

  const nitroUIVersion = await installedNitroUIVersion(project)
  // Contracts first: the generator writes its output before the surfaces are read, nitro-ui prepare runs or anything
  // is built, and a diagnostic or a name collision stops the run here.
  const generatorLines: string[] = []
  const { contract, discovery, contracts } = await readProjectContract(project, config.name, async (found) => {
    generatorLines.push(...(await generateContracts(project, found)))
  })
  log(`nuib package: ${config.name} ${config.version} (${variant}), ${platforms.join(' + ')}, out ${out}, cache ${cache}`)
  log(`contract: ${contract.surfaces.length} surfaces (${contract.surfaces.map((surface) => surface.name).join(', ')}), hash ${contractHash(contract).slice(0, 16)}`)
  if (discovery.state === 'no-files') log(discovery.line)
  if (contracts !== undefined) {
    log(contractsSummary(contracts))
    if (contracts.library.real !== resolve(contracts.library.directory)) log(`contracts: ${CONTRACT_PACKAGE} is a linked package: the generated code is written into ${contracts.library.real}`)
    for (const line of generatorLines) log(line)
    context.contracts = contractsContext(contracts)
  }

  const reports: LayerReport[] = []
  // The Bun that runs nitro-ui-cli and its bundler (context.bun), which may not be the runtime of this process.
  const toolchain: Record<string, string> = { bun: await bunVersion(context.bun), nuib: await cliVersion() }
  const builtin = []
  for (const module of BUILTIN_MODULES) builtin.push({ ...module, version: (await packageVersion(packageDirectory(module.package, cliDirectory))).version })
  const modules = new Map<string, { name: string; package: string; version: string }>(builtin.map((module) => [module.name, module]))
  const input: ManifestInput = { config, variant, nitroUIVersion, contract, nativeModules: [], toolchain }
  toolchain.hermes = (await packageVersion(packageDirectory('nitro-hermes', cliDirectory))).version
  if (contracts !== undefined) toolchain.contractGenerator = contracts.toolchain

  // No manifest while the binaries change, and each platform's output moves into <out> only after its step
  // (build, checks, leak barrier) returned. A failed run leaves the previous binaries or a partial set, never a manifest.
  const manifestFile = join(out, 'manifest.json')
  const staging = join(out, STAGING_DIRECTORY)
  await rm(manifestFile, { force: true })
  await rm(staging, { recursive: true, force: true })
  const staged = (platform: Platform): Context => ({ ...context, out: join(staging, platform) })
  // The last check of each platform, before its output moves into place (release fails, dev warns).
  const forbid = leakForbidList({ project: resolve(project), workspace: workspaceRoot(project), home: homedir() })
  const checkLeaks = (platform: Platform) => checkPackagedArtifacts({ platform, staged: join(staging, platform), out, variant, forbid, log })
  try {
    if (platforms.includes('ios')) {
      const ios = await steps.ios(staged('ios'), contract, options.iosSlices, options.iosExportList, variant)
      await checkLeaks('ios')
      await promoteStaged(join(staging, 'ios'), out)
      input.ios = ios.output
      reports.push(...ios.reports)
      Object.assign(toolchain, ios.toolchain)
      for (const module of ios.modules) modules.set(module.name, module)
    }
    if (platforms.includes('android')) {
      const android = await steps.android(staged('android'), contract, options.androidAbis, variant)
      await checkLeaks('android')
      await promoteStaged(join(staging, 'android'), out)
      input.android = android.output
      reports.push(...android.reports)
      Object.assign(toolchain, android.toolchain)
      for (const module of android.modules) modules.set(module.name, module)
    }
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
  input.nativeModules = [...modules.values()]
  const built = buildManifest(input)
  const manifest = { ...built, files: await hashArtifacts(out, config.name, config.version, built.platforms) }
  await writeFile(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`)
  const seconds = (performance.now() - started) / 1000
  await writeJson(join(cache, 'last-run.json'), { seconds, platforms, reports })
  log('')
  log('layer report:')
  for (const report of reports) log(`  ${formatReport(report)}`)
  log(`wrote ${manifestFile} in ${seconds.toFixed(1)}s`)
  return { out, manifest, variant }
}

/** The version of the Bun executable `bun` (this process's when it runs on Bun). */
async function bunVersion(bun: string): Promise<string> {
  if (process.versions.bun !== undefined && bun === process.execPath) return process.versions.bun
  return (await run([bun, '--version'])).trim()
}
