import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { formatReport, type LayerReport, readJson, writeJson } from './cache'
import type { Contract } from './contract'
import { emitKotlin, kotlinPackage } from './emit'
import { engineHash, type EngineSpec, readFingerprint, sha256, withContractKey } from './hash'
import type { AndroidOutput, AndroidSymbols } from './manifest'
import { run, versionOf } from './process'
import { type Context, prepare, projectModule, requirePreparedPlatform } from './project'
import { writeBytecodeSourceMap } from './publish/sourcemap'
import { androidSdk, hasDebugInfo, ndkTools, parseBuildId, parseCodeSize, SYMBOLS_DIRECTORY } from './publish/symbols'
import { leakForbidList, symbolsPolicy } from './platform/leaks'
import { androidContractModule, applyAndroidContractModule } from './platform/contract-module'
import { moduleSetupOf } from './platform/module-setup'
import { patchFiles } from './platform/patch-files'
import { gradlePrefixMapProperty, PATH_MAP_VERSION, type PrefixMap, pathPrefixMaps } from './platform/prefix-map'
import type { Variant } from './variant'

/**
 * Android: one AAR and its POM in a local `file://` Maven repository, built by the library's
 * scripts/package-android.sh, which this step calls (it also runs the AAR checks and the API leak barrier).
 *
 * Variants: `release`, or `dev` with the same coordinates and API, the same embedded release content, plus
 * nitro-ui-dev and the library's development loading (the packaging build adds them to the release build type;
 * packaging/build.gradle.kts). The variant is part of the engine key and is recorded in the manifest and in the AAR
 * as the asset `nitro-ui-brownfield/variant`, which `nuib dev android` and the pairing read from the installed app. The
 * variants' engines differ (the dev one compiles nitro-ui-dev's native module, `-DNITRO_UI_DEV_TOOLS=ON`), and
 * the native build tree has one fixed location (below), so the previous key's tree is kept aside (useEngineTree).
 *
 * - engine: the native build tree the packaging Gradle build uses, `<project>/.nitro/android/{cxx,runtime-build}`.
 *   Its location is fixed by nitro-ui-runtime's Gradle project, so the cache keeps a marker with the engine key
 *   (`<cache>/engine/android/engine.json`). When the key changes, the tree and its marker move to
 *   `<cache>/engine/android/trees/<key>/` and the new key's tree comes back from there if it was kept; one tree is
 *   kept aside, so alternating `nuib package` (release) and `nuib dev android` (dev) compiles each engine once. A hit
 *   leaves the tree, and CMake/ninja then compile nothing of the engine.
 * - framework object: NitroUIFramework.c.o inside that tree. The bundler rewrites the C file only when its bytes
 *   change (timestamp kept), so ninja recompiles it only for a new fingerprint. The marker records the last
 *   fingerprint per ABI: one framework object per engine entry, not one per fingerprint as on iOS.
 * - facade: the Kotlin generated from the contract (emit.ts) in package `<group>.<name in lower case>`, written to
 *   `<cache>/facade/android/src` and compiled into the library module by the packaging build. Its key is the
 *   SHA-256 of the generated source and of the module setup the library's Gradle build generates into the same
 *   module (platform/module-setup.ts), plus the contract key of a project with contracts; the source is rewritten only when it changes, so Gradle's Kotlin compile stays
 *   up to date otherwise. It never touches the native build tree.
 * - content: main.js (Hermes bytecode) and images, rebuilt every run (the script deletes Gradle's bundle output).
 *
 * Strip and symbols: AGP strips every `.so` it packages (`stripReleaseDebugSymbols`), so the AAR's libraries
 * are already stripped. The unstripped copies of the same Gradle run stay in the runtime's build tree
 * (`merged_native_libs`); this step copies them beside the artifact, `<out>/symbols/android/<abi>/<library>.so`, after
 * checking that each one's GNU build id is that of the library in the AAR. All of them carry DWARF before AGP strips
 * it (observed with NDK 29 and the 0.0.1-alpha.17 packages): libNitroUIRuntime.so (engine and framework, built by our CMake
 * as RelWithDebInfo), libhermesvm and libjsi (compiled from nitro-hermes' sources in the same build), libfbjni and
 * libc++_shared.
 */
interface PathsProperties {
  configDirectory: string
  runtimeDirectory: string
}

async function readProperties(file: string): Promise<Record<string, string>> {
  const values: Record<string, string> = {}
  for (const line of (await readFile(file, 'utf8')).split('\n')) {
    const match = /^([^#=]+)=(.*)$/.exec(line.trim())
    if (match !== null) values[match[1]!.trim()] = match[2]!.trim()
  }
  return values
}

async function files(directory: string, predicate: (path: string) => boolean): Promise<string[]> {
  if (!existsSync(directory)) return []
  const found: string[] = []
  for (const entry of await readdir(directory, { withFileTypes: true, recursive: true })) {
    const path = join(entry.parentPath, entry.name)
    if (entry.isFile() && predicate(path)) found.push(path)
  }
  return found
}

function match(text: string, pattern: RegExp): string {
  return pattern.exec(text)?.[1] ?? 'unknown'
}

/**
 * The notice `nuib package` prints after the Android step: the AAR carries our native libraries for `abis`
 * only, while dependencies in its POM (Cronet) bring more ABIs, so a device that picks one of those finds no
 * libNitroUIRuntime.so. Consumers restrict their ABIs; shipping more is a separate decision.
 */
export function androidAbiNotice(abis: string[]): string {
  const filter = abis.length === 1 ? `"${abis[0]}"` : `listOf(${abis.map((abi) => `"${abi}"`).join(', ')})`
  return (
    `android: notice: the AAR's own native libraries cover ${abis.join(', ')} only. Its dependencies (Cronet) bring other ABIs, ` +
    `so a consumer app must add ndk { abiFilters += ${filter} } to defaultConfig; otherwise a device or emulator whose ` +
    'primary ABI is another one installs the app and crashes with UnsatisfiedLinkError at the first configure.'
  )
}

/** The engine key's settings: the ABIs, the toolchain, the variant and the path map scheme. */
export function androidEngineSettings(abis: string[], variant: Variant, toolchain: Record<string, string>): Record<string, string> {
  return { abis: abis.join(','), ...toolchain, variant, pathMap: PATH_MAP_VERSION }
}

export interface EngineMarker {
  key: string
  fingerprints: Record<string, string>
}

/**
 * Puts the engine build tree for `key` at its fixed paths (`trees`), and returns its marker when that tree was built
 * before (a hit), else undefined with the paths empty. The tree in place, when its marker names another key, moves to
 * `<cache>/engine/android/trees/<its key>/`; the tree kept there for `key`, if any, comes back. One tree is kept
 * aside at most. A tree without a marker (a failed or interrupted build) is wiped, never kept.
 */
export async function useEngineTree(options: {
  cache: string
  trees: string[]
  key: string
  project: string
  log: (line: string) => void
  /** Moves a directory or file; a rename, so it fails across volumes (another --cache-dir). Tests replace it. */
  move?: (from: string, to: string) => Promise<void>
}): Promise<EngineMarker | undefined> {
  const { cache, trees, key, project, log, move = rename } = options
  const markerFile = join(cache, 'engine/android/engine.json')
  const marker = await readJson<EngineMarker>(markerFile)
  if (marker?.key === key) return marker
  const kept = join(cache, 'engine/android/trees')
  const entry = (entryKey: string) => join(kept, entryKey.slice(0, 20))
  const moveAll = async (pairs: [string, string][]) => {
    for (const [from, to] of pairs) if (existsSync(from)) await move(from, to)
  }
  let keptNow: string | undefined
  if (marker !== undefined) {
    const aside = entry(marker.key)
    await rm(aside, { recursive: true, force: true })
    await mkdir(aside, { recursive: true })
    try {
      await moveAll([...trees.map((tree): [string, string] => [tree, join(aside, basename(tree))]), [markerFile, join(aside, 'engine.json')]])
      keptNow = aside
    } catch (error) {
      // Another volume, or anything else: wipe as before rather than fail the package.
      log(`android: could not keep the engine tree aside (${(error as Error).message}); it is rebuilt when needed`)
      await rm(aside, { recursive: true, force: true })
    }
  }
  for (const tree of trees) await rm(tree, { recursive: true, force: true })
  await rm(markerFile, { force: true })

  const wanted = entry(key)
  const stored = await readJson<EngineMarker>(join(wanted, 'engine.json'))
  let restored: EngineMarker | undefined
  if (stored?.key === key) {
    try {
      await moveAll([...trees.map((tree): [string, string] => [join(wanted, basename(tree)), tree]), [join(wanted, 'engine.json'), markerFile]])
      restored = stored
    } catch (error) {
      log(`android: could not restore the engine tree kept for ${key.slice(0, 16)} (${(error as Error).message})`)
      for (const tree of trees) await rm(tree, { recursive: true, force: true })
      await rm(markerFile, { force: true })
    }
  }
  // Keep only the tree just put aside; when nothing was put aside (a failed build), the kept one stays.
  if (keptNow !== undefined || restored !== undefined) {
    if (existsSync(kept)) {
      for (const name of await readdir(kept)) if (join(kept, name) !== keptNow) await rm(join(kept, name), { recursive: true, force: true })
    }
  }
  const where = trees.map((tree) => relative(project, tree)).join(' and ')
  if (restored !== undefined) {
    log(`android: engine key changed; restored the build tree kept for key ${key.slice(0, 16)} (${where})${keptNow === undefined ? '' : `, kept ${marker!.key.slice(0, 16)} aside`}`)
  } else {
    log(`android: engine key changed, wiping ${where}${keptNow === undefined ? '' : ` (the tree for ${marker!.key.slice(0, 16)} is kept aside)`}`)
  }
  return restored
}

/** A command `nuib package` runs, as `--plan` prints it: argv, working directory and the environment it adds. */
export interface Invocation {
  command: string[]
  cwd?: string
  env?: Record<string, string>
}

/**
 * The Gradle wrapper the packaging build runs: the one nitro-ui-cli ships for the Android projects it creates
 * (`android/project/gradlew`), resolved from the project like every Nitro UI package. Every Nitro UI project has
 * nitro-ui-cli, so the wrapper exists wherever `nuib package` can run, and its Gradle is the one Nitro UI builds its
 * own apps with. Throws when it is missing, instead of packaging with an unknown Gradle.
 */
export function gradleWrapper(cliDirectory: string): { gradlew: string; properties: string } {
  const gradlew = join(cliDirectory, 'android/project/gradlew')
  const properties = join(cliDirectory, 'android/project/gradle/wrapper/gradle-wrapper.properties')
  for (const file of [gradlew, properties, join(cliDirectory, 'android/project/gradle/wrapper/gradle-wrapper.jar')]) {
    if (!existsSync(file)) throw new Error(`nitro-ui-cli has no Gradle wrapper at ${file}; nuib package runs the Android build with it (reinstall nitro-ui-cli)`)
  }
  return { gradlew, properties }
}

/** The run of the library's scripts/package-android.sh for this project: the real run and `--plan` both use it. */
export function androidPackagingInvocation(input: {
  context: Context
  variant: Variant
  abis: string[]
  repository: string
  sources: string
  kotlinPackageName: string
  prefixMaps: PrefixMap[]
  /** The contract library's directory when its module is compiled in (platform/contract-module.ts, androidContractModule). */
  contractLibrary?: string
}): Invocation {
  const { context, variant, abis, repository, sources, kotlinPackageName, prefixMaps, contractLibrary } = input
  const { group, artifact } = context.config.android!
  return {
    command: [join(context.library, 'scripts/package-android.sh'), context.project],
    env: {
      REPOSITORY: repository,
      ABIS: abis.join(','),
      GROUP: group,
      ARTIFACT: artifact,
      VERSION: context.config.version,
      SKIP_PREPARE: '1',
      VARIANT: variant,
      // The dev variant records the dev server it tries at launch; package-android.sh checks it.
      ...(variant === 'dev' ? { DEV_SERVER: context.devServer ?? 'http://localhost:8081' } : {}),
      GENERATED_SOURCES: sources,
      GENERATED_PACKAGE: kotlinPackageName,
      // A project with contracts: the packaging build compiles the contract library as its fourth project and
      // package-android.sh checks its API.
      ...(contractLibrary === undefined ? {} : { CONTRACT_LIBRARY: contractLibrary }),
      // The Gradle wrapper, and Gradle's build directories and project cache under the cache, not in the
      // installed library (node_modules).
      GRADLEW: gradleWrapper(cliDirectoryOf(context)).gradlew,
      BUILD_DIRECTORY: join(context.cache, 'android/packaging'),
      ORG_GRADLE_PROJECT_brownfieldPrefixMap: gradlePrefixMapProperty(prefixMaps),
    },
  }
}

/**
 * The facade key of the Android step: the SHA-256 of the generated Kotlin and of the module setup the library's Gradle
 * build generates into the same module; for a project with contracts, that and its contract key
 * (contracts/generator.ts), so an edit of a contract, which leaves the surfaces' Kotlin as it was, is still another key.
 */
export function androidFacadeKey(generated: { path: string; text: string }, moduleSetup: string, contractKey?: string): string {
  return withContractKey(sha256([`${generated.path}\n${generated.text}`, `module setup\n${moduleSetup}`].join('\n')), contractKey)
}

/**
 * Whether the facade sources on disk are this run's: the marker of the last successful packaging names this facade
 * key and every generated file is there with the same text. A hit leaves the sources alone, so Gradle's Kotlin compile
 * stays up to date and the facade classes of the last build are the ones packaged.
 */
export async function androidFacadeHit(markerKey: string | undefined, facadeKey: string, sources: string, files: { path: string; text: string }[]): Promise<boolean> {
  if (markerKey !== facadeKey) return false
  for (const file of files) {
    const path = join(sources, file.path)
    if (!existsSync(path) || (await readFile(path, 'utf8')) !== file.text) return false
  }
  return true
}

/** nitro-ui-cli's directory: `context.cli` is its `src/cli.ts`. */
export const cliDirectoryOf = (context: Context) => dirname(dirname(context.cli))

export async function packageAndroid(context: Context, contract: Contract, abis: string[], variant: Variant) {
  const { project, config, cache, library } = context
  const kotlinPackageName = kotlinPackage(config.android!.group, config.name)
  const generated = emitKotlin(contract, config.name, kotlinPackageName)
  const logs = join(cache, 'logs/android')
  await rm(logs, { recursive: true, force: true })

  context.log('android: prepare')
  await prepare(context, join(logs, 'prepare.log'))
  const pathsFile = await requirePreparedPlatform(project, 'android')
  const paths = (await readProperties(pathsFile)) as unknown as PathsProperties
  const configDirectory = paths.configDirectory
  // Before anything reads the prepared configuration: the contract library's module stays when the project has
  // contracts and leaves the build entirely when it has none.
  const { contractLibrary } = await applyAndroidContractModule(configDirectory, context.contracts !== undefined)
  const packages = JSON.parse(await readFile(join(configDirectory, 'packages.json'), 'utf8')) as {
    packages: Record<string, string>
    modules: { directory: string; name: string }[]
  }

  // Modules that Nitro UI sets up from NitroActivity.onCreate: the library's Gradle build generates that setup.
  const moduleSetup = await moduleSetupOf(library, configDirectory)
  for (const warning of moduleSetup.warnings) context.log(`android: ${warning}`)
  const facadeKey = androidFacadeKey(generated, moduleSetup.text, context.contracts?.key)
  const wrapperProperties = gradleWrapper(cliDirectoryOf(context)).properties
  const runtimeGradle = await readFile(join(paths.runtimeDirectory, 'build.gradle.kts'), 'utf8')
  const packagingGradle = await readFile(join(library, 'android/packaging/build.gradle.kts'), 'utf8')
  const toolchain = {
    ndk: match(runtimeGradle, /ndkVersion\s*=\s*"([^"]+)"/),
    agp: match(packagingGradle, /com\.android\.library"\) version "([^"]+)"/),
    kotlin: match(packagingGradle, /kotlin\.android"\) version "([^"]+)"/),
    gradle: match(await readFile(wrapperProperties, 'utf8'), /gradle-([\d.]+)-/),
    java: (await versionOf(['sh', '-c', 'java -version 2>&1'])).trim(),
  }
  const spec: EngineSpec = {
    platform: 'android',
    roots: [
      ...Object.entries(packages.packages).sort().map(([name, path]) => ({ label: `package/${name}`, path })),
      ...packages.modules.map((module) => ({ label: `module/${module.name}`, path: module.directory })),
      { label: 'package/nitro-ui-cli', path: cliDirectoryOf(context) },
      { label: 'generated/kotlin', path: join(configDirectory, 'kotlin') },
    ],
    files: [
      ...['config.cmake', 'modules.cmake', 'NitroUIAppOnLoad.cpp', 'NitroUIAppOnLoad.hpp', 'packages.json']
        .filter((name) => existsSync(join(configDirectory, name)))
        .map((name) => ({ label: `generated/${name}`, path: join(configDirectory, name) })),
      { label: 'gradle-wrapper.properties', path: wrapperProperties },
      ...(await patchFiles(project)),
    ],
    settings: androidEngineSettings(abis, variant, toolchain),
    normalize: context.normalize,
    exclude: context.contracts?.engineExclusions,
  }
  const engine = await engineHash(spec)
  const markerFile = join(cache, 'engine/android/engine.json')
  const cxx = join(configDirectory, 'cxx')
  const runtimeBuild = join(configDirectory, 'runtime-build')
  // The marker is written again only after a successful build, so a failed one is never reported as a hit.
  const marker = await useEngineTree({ cache, trees: [cxx, runtimeBuild], key: engine.hash, project, log: context.log })
  const engineHit = marker !== undefined

  // The generated facade: one source directory holding only the current files.
  const facadeDirectory = join(cache, 'facade/android')
  const sources = join(facadeDirectory, 'src')
  const facadeMarkerFile = join(facadeDirectory, 'facade.json')
  const facadeMarker = await readJson<{ key: string }>(facadeMarkerFile)
  const facadeHit = await androidFacadeHit(facadeMarker?.key, facadeKey, sources, [generated])
  if (!facadeHit) {
    await rm(sources, { recursive: true, force: true })
    for (const file of [generated]) {
      const path = join(sources, file.path)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, file.text)
    }
  }
  context.log(`android: facade ${kotlinPackageName}.${config.name} (key ${facadeKey.slice(0, 16)}, ${facadeHit ? 'source unchanged' : 'source rewritten'})`)

  const { group, artifact } = config.android!
  const repository = join(context.out, 'android/maven')
  const log = join(logs, 'package-android.log')
  context.log(`android: package-android.sh, ${variant} variant (log ${log})`)
  const start = Date.now()
  // Every native compile maps the home directory to ~ and the workspace to ., so the shipped libraries and the
  // unstripped ones under symbols/ name no path of this machine (packaging/build.gradle.kts reads the property).
  const prefixMaps = await pathPrefixMaps({ workspace: context.normalize[0]!, home: homedir() }) // normalize[0]: the workspace root
  const invocation = androidPackagingInvocation({ context, variant, abis, repository, sources, kotlinPackageName, prefixMaps, contractLibrary })
  await run(invocation.command, { log, env: invocation.env })
  const seconds = (Date.now() - start) / 1000

  const aar = join(repository, group.replaceAll('.', '/'), artifact, config.version, `${artifact}-${config.version}.aar`)
  if (!existsSync(aar)) throw new Error(`No AAR at ${aar}`)
  const bytecode = Buffer.from(await run(['sh', '-c', 'unzip -p "$1" assets/main.js | base64', 'sh', aar]), 'base64')
  // The framework C the packaging build compiled (the nitro-ui Gradle plugin's output for the release variant, which
  // both nuib variants build); readFingerprint takes the id from it and confirms the bytecode carries it.
  const frameworkSource = join(configDirectory, 'runtime-build/generated/nitroUI/framework/release/NitroUIFramework.c')
  if (!existsSync(frameworkSource)) throw new Error(`The packaging build wrote no ${frameworkSource}`)
  const fingerprint = readFingerprint(bytecode, await readFile(frameworkSource))
  const listing = (await run(['unzip', '-l', aar])).split('\n')
  const classes = join(cache, 'symbols/android/classes.jar')
  await mkdir(dirname(classes), { recursive: true })
  await run(['sh', '-c', 'unzip -p "$1" classes.jar > "$2"', 'sh', aar, classes])
  const facadePath = `${kotlinPackageName.replaceAll('.', '/')}/`
  const facadeClasses = (await run(['unzip', '-l', classes]))
    .split('\n')
    .filter((line) => line.trim().split(/\s+/).pop()?.startsWith(facadePath) === true)
    .reduce((sum, line) => sum + Number(line.trim().split(/\s+/)[0]), 0)
  const entrySize = (name: string) => Number(listing.find((line) => line.trim().endsWith(` ${name}`))?.trim().split(/\s+/)[0] ?? 0)

  await writeJson(facadeMarkerFile, { key: facadeKey, package: kotlinPackageName })
  const kotlinLog = await readFile(log, 'utf8')
  const reports: LayerReport[] = [
    { platform: 'android', layer: 'content', target: '', key: '', hit: false, steps: 'Gradle bundle task (bundle + hermesc + shermes -emit-c)' },
    {
      platform: 'android',
      layer: 'facade',
      target: '',
      key: facadeKey,
      hit: facadeHit,
      steps: facadeHit ? 'source unchanged (Gradle has nothing new to compile)' : `source rewritten, ${/generated facade classes: (\d+)/.exec(kotlinLog)?.[1] ?? '?'} classes compiled into the library module`,
    },
  ]
  const abiSizes: AndroidOutput['abis'] = {}
  const abiSymbols: AndroidSymbols['abis'] = {}
  const tools = ndkTools(androidSdk(), toolchain.ndk)
  await rm(join(context.out, SYMBOLS_DIRECTORY, 'android'), { recursive: true, force: true })
  const fingerprints: Record<string, string> = { ...(engineHit ? marker?.fingerprints : {}) }
  for (const abi of abis) {
    // AGP builds the release variant as CMake RelWithDebInfo; CompilerId objects come from CMake's own probes.
    const tree = (path: string) => path.includes(`/${abi}/`) && !path.includes('/Debug/') && !path.includes('/CompilerId')
    const objects = await files(cxx, (path) => path.endsWith('.o') && tree(path))
    const rebuilt: string[] = []
    let frameworkObject = 0
    let frameworkObjectPath: string | undefined
    let frameworkRebuilt = false
    for (const object of objects) {
      const info = await stat(object)
      const fresh = info.mtimeMs >= start
      if (object.endsWith('NitroUIFramework.c.o')) {
        frameworkObject = info.size
        frameworkObjectPath = object
        frameworkRebuilt = fresh
      } else if (fresh) rebuilt.push(object)
    }
    const frameworkHit = engineHit && marker?.fingerprints?.[abi] === fingerprint
    const engineReport: LayerReport = { platform: 'android', layer: 'engine', target: abi, key: engine.hash, hit: engineHit, steps: `${rebuilt.length} of ${objects.length} objects compiled`, seconds: engineHit ? undefined : seconds }
    const frameworkSteps = `${frameworkRebuilt ? 'NitroUIFramework.c compiled' : 'NitroUIFramework.c.o reused'}${frameworkHit === frameworkRebuilt ? ' (unexpected for this key)' : ''}`
    const frameworkReport: LayerReport = { platform: 'android', layer: 'framework', target: abi, key: fingerprint, hit: frameworkHit, steps: frameworkSteps, seconds: engineHit && !frameworkHit ? seconds : undefined }
    reports.push(engineReport, frameworkReport)
    fingerprints[abi] = fingerprint
    const libraries = listing.filter((line) => line.includes(`jni/${abi}/`) && !line.includes('libNitroUIRuntime.so'))
    const symbols = await copyUnstripped(context, aar, abi, runtimeBuild, tools)
    abiSymbols[abi] = symbols.libraries
    abiSizes[abi] = {
      runtimeLibrary: entrySize(`jni/${abi}/libNitroUIRuntime.so`),
      runtimeLibraryUnstripped: symbols.runtimeLibraryUnstripped,
      frameworkObject,
      frameworkCode: frameworkObjectPath === undefined ? 0 : parseCodeSize(await run([join(tools, 'llvm-size'), frameworkObjectPath])),
      bytecode: entrySize('assets/main.js'),
      libraries: libraries.reduce((sum, line) => sum + Number(line.trim().split(/\s+/)[0]), 0),
    }
  }
  await writeJson(markerFile, { key: engine.hash, inputs: engine.inputs, fingerprints })
  for (const report of reports) context.log(formatReport(report))
  context.log(androidAbiNotice(abis))

  const modules = []
  for (const module of packages.modules) modules.push(await projectModule(module.directory, 'android'))
  context.log('android: source map of main.js (Hermes bytecode)')
  const sourceMap = await writeBytecodeSourceMap({ project, cliDirectory: cliDirectoryOf(context), platform: 'android', bytecode, bundlerMap: join(configDirectory, 'runtime-build/generated/nitroUI/sourcemaps/release/main.hbc.map'), out: context.out })
  context.log(sourceMap.status === 'written' ? `android: wrote ${sourceMap.path} and ${sourceMap.bundle}` : `android: no source map: ${sourceMap.reason}`)
  const output: AndroidOutput = {
    engine: engine.hash,
    framework: fingerprint,
    facade: facadeKey,
    package: kotlinPackageName,
    repository: 'android/maven',
    aar: (await stat(aar)).size,
    facadeClasses,
    abis: abiSizes,
    symbols: { abis: abiSymbols, sourceMap },
  }
  return { output, reports, modules, toolchain, seconds }
}

/**
 * The unstripped libraries of one ABI, from the same Gradle run as the AAR, copied beside the artifact. Each must have
 * the GNU build id of the stripped library in the AAR; a library the AAR has and the build tree lacks is an error.
 */
async function copyUnstripped(context: Context, aar: string, abi: string, runtimeBuild: string, tools: string) {
  const merged = join(runtimeBuild, 'intermediates/merged_native_libs/release/mergeReleaseNativeLibs/out/lib', abi)
  const names = (await run(['unzip', '-Z1', aar])).split('\n').filter((name) => name.startsWith(`jni/${abi}/`) && name.endsWith('.so')).map((name) => name.split('/').pop()!)
  const scratch = join(context.cache, 'symbols/android', abi)
  await rm(scratch, { recursive: true, force: true })
  await mkdir(scratch, { recursive: true })
  const directory = join(SYMBOLS_DIRECTORY, 'android', abi)
  await mkdir(join(context.out, directory), { recursive: true })
  const libraries: AndroidSymbols['abis'][string] = {}
  let runtimeLibraryUnstripped = 0
  for (const name of names.sort()) {
    const unstripped = join(merged, name)
    if (!existsSync(unstripped)) throw new Error(`No unstripped ${name} for ${abi} at ${unstripped}; the AGP layout changed`)
    const shipped = join(scratch, name)
    await run(['sh', '-c', 'unzip -p "$1" "$2" > "$3"', 'sh', aar, `jni/${abi}/${name}`, shipped])
    const buildId = parseBuildId(await run([join(tools, 'llvm-readelf'), '-n', unstripped]))
    const shippedId = parseBuildId(await run([join(tools, 'llvm-readelf'), '-n', shipped]))
    if (buildId !== shippedId) throw new Error(`${abi}/${name}: the unstripped build id ${buildId} is not the AAR's ${shippedId}`)
    // A prebuilt whose DWARF names only another machine (fbjni's CI) is withheld; this machine's paths still go
    // out, so the release check of nuib package fails on them.
    const policy = symbolsPolicy(name, await readFile(unstripped), leakForbidList({ project: context.project, workspace: context.normalize[0]!, home: homedir() }))
    if (!policy.publish) {
      context.log(`android ${abi}: ${name}: unstripped copy not published, its debug info names another machine's paths (${policy.findings.length}, e.g. ${policy.findings[0]!.text.slice(0, 80)}); the stripped library in the AAR is unchanged`)
      continue
    }
    const path = join(directory, name)
    await copyFile(unstripped, join(context.out, path))
    libraries[name] = { buildId, path, debugInfo: hasDebugInfo(await run([join(tools, 'llvm-readelf'), '-S', '-W', unstripped])) }
    if (name === 'libNitroUIRuntime.so') runtimeLibraryUnstripped = (await stat(unstripped)).size
    context.log(`android ${abi}: ${name} build id ${buildId}${libraries[name]!.debugInfo ? ', with DWARF' : ''} (${(await stat(unstripped)).size} → ${(await stat(shipped)).size} bytes)`)
  }
  await rm(scratch, { recursive: true, force: true })
  return { libraries, runtimeLibraryUnstripped }
}

/**
 * `nuib package --plan` for Android: the paths and commands the Android step would use, without building. The
 * project must be prepared (the plan runs `nitro-ui prepare` first, as the step does). package-android.sh runs with
 * PLAN=1 and prints its own resolution (wrapper, packaging build, outputs, Gradle command lines), so the plan shows
 * what the script would run, not only what this file passes it.
 */
export async function planAndroid(context: Context, abis: string[], variant: Variant) {
  const { project, config, cache } = context
  const pathsFile = await requirePreparedPlatform(project, 'android')
  const paths = await readProperties(pathsFile)
  const kotlinPackageName = kotlinPackage(config.android!.group, config.name)
  const repository = join(context.out, 'android/maven')
  const sources = join(cache, 'facade/android/src')
  const prefixMaps = await pathPrefixMaps({ workspace: context.normalize[0]!, home: homedir() })
  // The decision the run makes, read without changing the prepared files.
  const prepared = JSON.parse(await readFile(join(paths.configDirectory!, 'packages.json'), 'utf8')) as { modules: { directory: string }[] }
  const { contractLibrary } = androidContractModule(prepared.modules, context.contracts !== undefined)
  const invocation = androidPackagingInvocation({ context, variant, abis, repository, sources, kotlinPackageName, prefixMaps, contractLibrary })
  const script = JSON.parse(await run(invocation.command, { env: { ...invocation.env, PLAN: '1' } })) as Record<string, unknown>
  const wrapper = gradleWrapper(cliDirectoryOf(context))
  return {
    paths: { file: pathsFile, cliDirectory: paths.cliDirectory, runtimeDirectory: paths.runtimeDirectory, configDirectory: paths.configDirectory },
    gradleWrapper: { ...wrapper, gradle: match(await readFile(wrapper.properties, 'utf8'), /gradle-([\d.]+)-/) },
    packagingBuild: join(context.library, 'android/packaging'),
    packageAndroid: invocation,
    script,
    outputs: { repository, facadeSources: sources, logs: join(cache, 'logs/android'), engineMarker: join(cache, 'engine/android/engine.json'), symbols: join(context.out, SYMBOLS_DIRECTORY, 'android') },
  }
}
