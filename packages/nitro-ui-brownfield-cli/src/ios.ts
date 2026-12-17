import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, readlink, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { formatReport, type LayerReport, readJson, writeJson } from './cache'
import type { Contract } from './contract'
import { emitSwift } from './emit'
import { engineHash, type EngineSpec, readFingerprint, sha256, withContractKey } from './hash'
import type { IOSOutput, IOSSymbols } from './manifest'
import { run, versionOf } from './process'
import { plistStrings } from './plist'
import { type Context, prepare, projectModule, requirePreparedPlatform } from './project'
import { writeBytecodeSourceMap } from './publish/sourcemap'
import { parseCodeSize, parseMachOUuid, SYMBOLS_DIRECTORY } from './publish/symbols'
import { neutralizeDsymRelocations } from './platform/dsym'
import { PATH_MAP_VERSION, type PrefixMap, pathPrefixMaps, xcodePrefixMapSettings } from './platform/prefix-map'
import { patchFiles } from './platform/patch-files'
import { CONTRACT_FACADE_DIRECTORY, type ContractModule, contractFacadeLinks, contractGeneratedFiles, preparedContractModule, wrapperModuleDirectory } from './platform/contract-module'
import { stagedModuleFiles, OWN_MODULE_PACKAGE, projectModules } from './platform/project-modules'
import { DEV_SERVER_INFO_KEY, iosBuildSettings, VARIANT_INFO_KEY, type Variant } from './variant'

/**
 * iOS: one dynamic XCFramework (facade + core + engine + this project's content) and a SwiftPM wrapper package
 * with a local `binaryTarget`. The steps are those of the library's first iOS packaging script, folded in here so each
 * layer can come from its cache:
 *
 * - engine: a staging package (scripts/ios/binary-package.swift next to copies of the prepared `.nitro/native`
 *   packages) and its Xcode DerivedData, both under `<cache>/engine/ios/<engine key>/`. A hit reuses them, so
 *   xcodebuild compiles nothing of the engine.
 * - facade: the Swift generated from the contract (emit.ts), compiled into the facade module next to the base API.
 *   Its key is the SHA-256 of the generated source, so it covers the contract, the emitter and the module name; a
 *   project with contracts adds its contract key ([iosFacadeKey]).
 *   The facade's interface is stored per key under `<engine entry>/facade/<slice>/<key>/`. A miss recompiles Swift
 *   only (the facade and the core's Swift that imports it), never the engine's C and C++.
 * - framework object: the slice binary linked with the framework compiled to C, under
 *   `<engine entry>/framework/<slice>/<fingerprint>/<facade key>/<C key>/` ([frameworkEntryPath]): the binary holds
 *   both, so it is keyed by both, and by the SHA-256 of the `NitroUIFramework.c` it compiles, because the bundler
 *   (shermes and its flags) is in no other key: new C for the same JavaScript is a miss. A hit starts no xcodebuild
 *   at all; a miss compiles what changed and links.
 * - content: main.hbc, bundled every run.
 *
 * Strip and symbols: the framework entry also keeps the slice's dSYM, which Xcode writes next to the products
 * (`<module>.framework.dSYM`, DWARF of every object linked in, Hermes and the engine included), so a hit still has
 * the symbols of the binary it reuses; an entry without one is a miss. The assembled binary is stripped of local
 * symbols (`strip -x`: the exported facade symbols and `nuib_make_engine` stay, the UUID stays), then signed. The dSYM
 * goes beside the artifact, `<out>/symbols/ios/<slice directory>/<module>.framework.dSYM`, never inside it, and the
 * manifest records the UUID that ties the two.
 *
 * The public module is named after the artifact (`brownfield.name`): the binary manifest reads the name from
 * `facade-name.txt` and names the facade target, product and framework after it, and the core, whose sources
 * `import NitroBrownfield`, is compiled with `-module-alias NitroBrownfield=<name>`. In a source build (the
 * library's Package.swift) the module stays `NitroBrownfield`.
 *
 * Contracts: for a project with contracts, the contract library's module is compiled into the same binary
 * ([stageContractFacade]). Its app-facing Swift (the fixed runtime, the binding to the base and the generated
 * per-contract code) is linked into the facade target, so the app imports one module; its Nitro core is a set of
 * targets of the binary manifest, compiled from the installed library (`contract/` in the staging package) with
 * `-module-alias NitroBrownfieldContract=<name>`. Its autolinking registers it when the binary loads. The generated
 * code is outside the engine key (EngineSpec.exclude) and inside the facade key, so a contract edit reuses the
 * engine entry and recompiles what changed there.
 */

export type Slice = 'simulator' | 'device'
const SLICES: Record<Slice, { destination: string; sdk: string; triple: string; directory: string }> = {
  simulator: { destination: 'generic/platform=iOS Simulator', sdk: 'iphonesimulator', triple: 'arm64-apple-ios-simulator', directory: 'ios-arm64-simulator' },
  device: { destination: 'generic/platform=iOS', sdk: 'iphoneos', triple: 'arm64-apple-ios', directory: 'ios-arm64' },
}

interface EngineEntry {
  key: string
  inputs: { label: string; digest: string }[]
}

async function sameBytes(a: string, b: string): Promise<boolean> {
  if (!existsSync(a) || !existsSync(b)) return false
  return (await readFile(a)).equals(await readFile(b))
}

/** Compile steps xcodebuild printed, by kind; the facade's Swift, the framework's compile and the final link apart. */
export function countSteps(log: string, module: string): { engine: string; facade: string; framework: boolean; link: boolean } {
  const counts = new Map<string, number>()
  const facade = new Map<string, number>()
  let framework = false
  let link = false
  for (const line of log.split('\n')) {
    const match = /^(CompileC|SwiftCompile|SwiftEmitModule|CompileSwiftSources|Ld|Libtool) /.exec(line)
    if (match === null) continue
    const kind = match[1]!
    if (kind === 'CompileC' && line.includes('NitroUIFramework.o ')) {
      framework = true
      continue
    }
    if (kind === 'Ld' && line.includes(`${module}.framework/${module} `)) {
      link = true
      continue
    }
    const target = line.includes(`(in target '${module}' `) ? facade : counts
    target.set(kind, (target.get(kind) ?? 0) + 1)
  }
  const engine = ['CompileC', 'SwiftCompile', 'Libtool', 'Ld'].map((kind) => `${counts.get(kind) ?? 0} ${kind}`).join(', ')
  const facadeSteps = ['SwiftCompile', 'SwiftEmitModule'].map((kind) => `${facade.get(kind) ?? 0} ${kind}`).join(', ')
  return { engine, facade: facadeSteps, framework, link }
}

/**
 * Strings only development code puts in a binary (NitroUIDev and the library's development loading, compiled
 * under `DEBUG`): a measurement counted 0 in release and 6 in dev. The iOS counterpart of
 * package-android.sh's check for `com/margelo/nitro/dev/` classes.
 */
export const DEVELOPMENT_MARKERS = /dev-server|NitroBrownfieldDevServer|nitro-ui-brownfield-dev|client\.js|DevBundleLoader|nitroUIDevMenu/

/**
 * The printable runs of four or more characters in `bytes`, one per line, as `strings -a` lists them (ASCII, tab
 * included). Read here so the check needs no binutils.
 */
export function printableStrings(bytes: Uint8Array): string[] {
  const found: string[] = []
  let start = -1
  for (let index = 0; index <= bytes.length; index++) {
    const byte = index < bytes.length ? bytes[index]! : 0
    const printable = (byte >= 0x20 && byte <= 0x7e) || byte === 0x09
    if (printable) {
      if (start < 0) start = index
    } else if (start >= 0) {
      if (index - start >= 4) found.push(Buffer.from(bytes.subarray(start, index)).toString('latin1'))
      start = -1
    }
  }
  return found
}

/**
 * Checks one assembled, signed slice: its Info.plist records `variant`, a release binary holds none of
 * [DEVELOPMENT_MARKERS] and a dev binary holds them. The dev slice records `devServer` (default
 * `http://localhost:8081`) under [DEV_SERVER_INFO_KEY] and the release slice no URL. Returns the number of
 * matching strings. Reads the Info.plist and the binary in JavaScript.
 */
export async function checkSliceVariant(binary: string, plist: string, variant: Variant, slice: string, devServer = 'http://localhost:8081'): Promise<number> {
  const strings = plistStrings(await readFile(plist))
  const recorded = strings[VARIANT_INFO_KEY] ?? '(none)'
  if (recorded !== variant) throw new Error(`the ${slice} slice records ${VARIANT_INFO_KEY} "${recorded}", not "${variant}"`)
  const url = strings[DEV_SERVER_INFO_KEY]
  if (variant === 'release' && url !== undefined) {
    throw new Error(`the release ${slice} slice records ${DEV_SERVER_INFO_KEY} "${url}"; the release variant carries no dev server URL`)
  }
  if (variant === 'dev' && url !== devServer) throw new Error(`the ${slice} slice records ${DEV_SERVER_INFO_KEY} "${url ?? '(none)'}", not "${devServer}"`)
  const matches = printableStrings(await readFile(binary)).filter((line) => DEVELOPMENT_MARKERS.test(line))
  if (variant === 'release' && matches.length > 0) {
    throw new Error(`the release ${slice} binary contains development code (${matches.length} strings matching ${DEVELOPMENT_MARKERS.source}, for example ${JSON.stringify(matches[0])}); it would ship development loading`)
  }
  if (variant === 'dev' && matches.length === 0) throw new Error(`the dev ${slice} binary contains no development code (no string matches ${DEVELOPMENT_MARKERS.source})`)
  return matches.length
}

/** The framework entry of one slice; `frameworkSource` is the SHA-256 of the emitted NitroUIFramework.c. */
export function frameworkEntryPath(entry: string, slice: Slice, fingerprint: string, facadeKey: string, frameworkSource: string): string {
  return join(entry, 'framework', slice, fingerprint, facadeKey.slice(0, 20), frameworkSource.slice(0, 20))
}

/**
 * The facade key of the iOS step: the SHA-256 of the generated Swift, so it covers the surfaces, the emitter and the
 * module name; for a project with contracts, that and its contract key (contracts/generator.ts), so an edit of a
 * contract, which leaves the surfaces' Swift as it was, is still another key.
 */
export function iosFacadeKey(generatedSwift: string, contractKey?: string): string {
  return withContractKey(sha256(generatedSwift), contractKey)
}

/**
 * Where one slice's cached layers are and which of them this run reuses. A framework hit starts no xcodebuild: the
 * slice binary of that entry is assembled with this run's bytecode. So everything compiled into the binary has to be
 * in the entry's path: the engine entry, the fingerprint, the facade key and the compiled C.
 */
export function iosSliceCache(input: { entry: string; slice: Slice; module: string; fingerprint: string; facadeKey: string; frameworkSourceKey: string }) {
  const { entry, slice, module, fingerprint, facadeKey, frameworkSourceKey } = input
  const engineMarker = join(entry, `engine-${slice}.json`)
  const facadeEntry = join(entry, 'facade', slice, facadeKey.slice(0, 20))
  const storedInterface = join(facadeEntry, `${module}.swiftinterface`)
  const frameworkEntry = frameworkEntryPath(entry, slice, fingerprint, facadeKey, frameworkSourceKey)
  const dsymName = `${module}.framework.dSYM`
  const engineHit = existsSync(engineMarker)
  const facadeStored = engineHit && existsSync(storedInterface)
  const frameworkHit = facadeStored && existsSync(join(frameworkEntry, 'framework.json')) && existsSync(join(frameworkEntry, dsymName))
  return { engineMarker, facadeEntry, storedInterface, frameworkEntry, dsymName, engineHit, facadeStored, frameworkHit }
}

/** The `-target` of an interface's flags line, to check it belongs to the slice it is stored for. */
function interfaceTarget(text: string): string | undefined {
  return /swift-module-flags:.*?-target (\S+)/.exec(text)?.[1]
}

/** The engine key's settings: what changes the compiled engine besides the native sources and versions. */
export function iosEngineSettings(input: {
  minimum: string
  module: string
  exportList: boolean
  variant: Variant
  toolchain: { xcode: string; swift: string }
  /** The contract library's module is compiled in: the staging package then has other targets. Absent otherwise, so a project without contracts keeps its key. */
  contracts?: boolean
}): Record<string, string> {
  return {
    minimum: input.minimum,
    module: input.module,
    exportList: String(input.exportList),
    arch: 'arm64',
    variant: input.variant,
    ...input.toolchain,
    pathMap: PATH_MAP_VERSION,
    ...(input.contracts === true ? { contracts: 'compiled in' } : {}),
  }
}

/**
 * The contract library's module as nitro-ui prepare listed it (`prepared`), and the same module when the iOS binary
 * compiles it in (`compiledIn`): for a project with contracts. With none there is nothing to compile
 * (platform/contract-module.ts); the binary never links it from its prepared package either way.
 */
export async function iosContractModule(native: string, entries: string[], hasContracts: boolean): Promise<{ prepared?: ContractModule; compiledIn?: ContractModule }> {
  const prepared = await preparedContractModule(native, entries)
  return { prepared, compiledIn: hasContracts ? prepared : undefined }
}

/** A command `nuib package` runs, as `--plan` prints it. */
export interface Invocation {
  command: string[]
  cwd?: string
  env?: Record<string, string>
}

/**
 * The engine entry of this run: the key (prepared native packages, the library, nitro-ui-cli, toolchain and settings)
 * and where its staging package and DerivedData live in the cache. The real run and `--plan` both use it.
 */
export async function iosEngine(context: Context, exportList: boolean, variant: Variant) {
  const { project, config, cache, library } = context
  const native = join(project, '.nitro/native')
  const toolchain = {
    // The whole `xcodebuild -version` text: version and build number.
    xcode: (await run(['xcodebuild', '-version'])).trim().split('\n').join(' '),
    swift: await versionOf(['xcrun', 'swift', '--version']),
  }
  const entries = (await readdir(native)).sort()
  const { prepared: preparedContract, compiledIn: contract } = await iosContractModule(native, entries, context.contracts !== undefined)
  const spec: EngineSpec = {
    platform: 'ios',
    roots: [
      ...entries.map((name) => ({ label: `native/${name}`, path: join(native, name) })),
      { label: 'package/nitro-ui-brownfield', path: library },
      { label: 'package/nitro-ui-cli', path: dirname(dirname(context.cli)) },
    ],
    files: await patchFiles(project),
    settings: iosEngineSettings({ minimum: config.ios!.minimum, module: config.name, exportList, variant, toolchain, contracts: contract !== undefined }),
    normalize: context.normalize,
    exclude: context.contracts?.engineExclusions,
  }
  const engine = await engineHash(spec)
  const entry = join(cache, 'engine/ios', engine.hash.slice(0, 20))
  const staging = join(entry, 'native')
  return { native, toolchain, entries, engine, entry, staging, pkg: join(staging, 'nitro-ui-brownfield'), derivedData: join(entry, 'dd'), preparedContract, contract }
}

/** The release bundle of the project (main.hbc and NitroUIFramework.c), by nitro-ui-cli's `bundle --xcode`. */
export function iosBundleInvocation(context: Context, content: string): Invocation {
  return {
    command: [context.bun, context.cli, 'bundle', '--root', context.project, '--xcode'],
    cwd: context.project,
    env: { TARGET_BUILD_DIR: content, UNLOCALIZED_RESOURCES_FOLDER_PATH: 'res', DERIVED_FILE_DIR: join(content, 'derived'), CONFIGURATION: 'Release' },
  }
}

/** The xcodebuild run that compiles one slice of the staging package. */
export function xcodebuildInvocation(input: { module: string; slice: Slice; derivedData: string; pkg: string; variant: Variant; prefixMaps: PrefixMap[] }): Invocation {
  const { module, slice, derivedData, pkg, variant, prefixMaps } = input
  return {
    command: ['xcodebuild', '-scheme', module, '-configuration', 'Release', '-destination', SLICES[slice].destination, '-derivedDataPath', derivedData, 'ARCHS=arm64', 'ONLY_ACTIVE_ARCH=NO', ...iosBuildSettings(variant), ...xcodePrefixMapSettings(prefixMaps), 'build'],
    cwd: pkg,
  }
}

/**
 * `nuib package --plan` for iOS: the paths and commands the iOS step would use, without building. Needs the
 * prepared project (the plan runs `nitro-ui prepare` first). Reads `xcodebuild -version`, which builds nothing.
 */
export async function planIOS(context: Context, slices: Slice[], exportList: boolean, variant: Variant) {
  const { config, cache, library } = context
  await requirePreparedPlatform(context.project, 'ios')
  const engine = await iosEngine(context, exportList, variant)
  const prefixMaps = await pathPrefixMaps({ workspace: context.normalize[0]!, home: homedir() })
  const content = join(cache, 'content/ios')
  const module = config.name
  const wrapper = join(context.out, 'ios', config.name)
  const xcframework = join(wrapper, `${module}.xcframework`)
  return {
    engine: { key: engine.engine.hash.slice(0, 20), entry: engine.entry, staging: engine.staging, package: engine.pkg, derivedData: engine.derivedData, toolchain: engine.toolchain },
    native: engine.native,
    stagedFromLibrary: {
      manifest: join(library, 'scripts/ios/binary-package.swift'),
      ios: join(library, 'ios'),
      nitrogen: join(library, 'nitrogen'),
      facade: join(library, 'facade'),
    },
    stagedFromProject: stagedNativePackages(engine.native, engine.entries, engine.preparedContract),
    bundle: iosBundleInvocation(context, content),
    xcodebuild: slices.map((slice) => ({ slice, ...xcodebuildInvocation({ module, slice, derivedData: engine.derivedData, pkg: engine.pkg, variant, prefixMaps }) })),
    createXcframework: {
      command: ['xcodebuild', '-create-xcframework', ...slices.flatMap((slice) => ['-framework', join(cache, 'assemble', slice, `${module}.framework`)]), '-output', xcframework],
    },
    barrier: { command: [join(library, 'scripts/check-facade-interface.sh'), xcframework] },
    outputs: { package: wrapper, xcframework, symbols: join(context.out, SYMBOLS_DIRECTORY, 'ios'), content, logs: join(cache, 'logs/ios') },
  }
}

/**
 * The packages of `.nitro/native` copied into the staging package: all but this library's own module and the contract
 * library's, which the staging package builds from its own targets (the contract library's only when the project has
 * contracts: platform/contract-module.ts).
 */
function stagedNativePackages(native: string, entries: string[], contract: ContractModule | undefined): string[] {
  return entries.filter((name) => name !== OWN_MODULE_PACKAGE && name !== contract?.wrapper).map((name) => join(native, name))
}

/**
 * Links the contract library's app-facing Swift into `facade/contract/` of the staging package
 * (platform/contract-module.ts, [contractFacadeLinks]), or removes that folder when `library` is undefined. Run on
 * every run, not only for a new engine entry: the engine key leaves the generated code out, so one entry sees the
 * contracts change. Links that are already right are left alone, so Xcode recompiles only what changed. When the
 * generated files the binary compiles are not the ones of the last run, the binary manifest's time is set, so Xcode
 * reads it again and compiles the new files (it keeps the file lists of the last manifest it read).
 */
export async function stageContractFacade(pkg: string, library: string | undefined): Promise<{ links: number; changed: boolean }> {
  const folder = join(pkg, 'facade', CONTRACT_FACADE_DIRECTORY)
  const record = join(pkg, 'contract-files.txt')
  if (library === undefined) {
    await rm(folder, { recursive: true, force: true })
    await rm(record, { force: true })
    return { links: 0, changed: false }
  }
  const links = await contractFacadeLinks(library)
  await mkdir(folder, { recursive: true })
  const wanted = new Map(links.map((link) => [link.name, link.target]))
  for (const name of await readdir(folder)) {
    const target = wanted.get(name)
    if (target === undefined || (await readlink(join(folder, name)).catch(() => undefined)) !== target) await rm(join(folder, name), { force: true })
  }
  for (const { name, target } of links) if (!existsSync(join(folder, name))) await symlink(target, join(folder, name))
  const files = `${(await contractGeneratedFiles(library)).join('\n')}\n`
  const changed = !existsSync(record) || (await readFile(record, 'utf8')) !== files
  if (changed) {
    await writeFile(record, files)
    const now = new Date()
    await utimes(join(pkg, 'Package.swift'), now, now)
  }
  return { links: links.length, changed }
}

export async function packageIOS(context: Context, contract: Contract, slices: Slice[], exportList: boolean, variant: Variant = 'release') {
  const { project, config, cache, library } = context
  const module = config.name
  const generated = emitSwift(contract, module)
  const facadeKey = iosFacadeKey(generated.text, context.contracts?.key)
  const logs = join(cache, 'logs')
  await rm(join(logs, 'ios'), { recursive: true, force: true })
  const log = (name: string) => join(logs, 'ios', `${name}.log`)
  const native = join(project, '.nitro/native')

  context.log('ios: prepare')
  await prepare(context, log('prepare'))
  await requirePreparedPlatform(project, 'ios')

  const { toolchain, entries, engine, entry, staging, pkg, derivedData, preparedContract, contract: contractModule } = await iosEngine(context, exportList, variant)
  const stored = await readJson<EngineEntry>(join(entry, 'engine.json'))
  if (stored?.key !== engine.hash) {
    context.log(`ios: new engine entry ${entry}`)
    await rm(entry, { recursive: true, force: true })
    await mkdir(staging, { recursive: true })
    for (const path of stagedNativePackages(native, entries, preparedContract)) await run(['cp', '-RP', path, staging])
    // The project's other Nitro modules: linked by the binary manifest and registered when the binary loads.
    const modules = projectModules(
      await readFile(join(project, '.nitro/app/Package.swift'), 'utf8'),
      await readFile(join(project, '.nitro/app/Sources/NitroUIApp.cpp'), 'utf8'),
      preparedContract === undefined ? [] : [preparedContract],
    )
    for (const file of stagedModuleFiles(modules)) {
      await mkdir(dirname(join(pkg, file.path)), { recursive: true })
      await writeFile(join(pkg, file.path), file.text)
    }
    await mkdir(join(pkg, 'content'), { recursive: true })
    await mkdir(join(pkg, 'interface'), { recursive: true })
    await copyFile(join(library, 'scripts/ios/binary-package.swift'), join(pkg, 'Package.swift'))
    for (const source of ['ios', 'nitrogen']) await symlink(join(library, source), join(pkg, source))
    // The contract library, whose Nitro core the binary manifest compiles when this link exists.
    if (contractModule !== undefined) await symlink(contractModule.directory, join(pkg, 'contract'))
    // The facade target: the library's hand-written base API (linked file by file) plus the generated Swift.
    await mkdir(join(pkg, 'facade'))
    for (const file of (await readdir(join(library, 'facade'))).filter((name) => name.endsWith('.swift')).sort()) {
      await symlink(join(library, 'facade', file), join(pkg, 'facade', file))
    }
    const symbols = `_$s${module.length}${module}`
    const exports = exportList
      ? ['_nuib_make_engine', `${symbols}*`, `_OBJC_CLASS_$__TtC${module.length}${module}*`, `_OBJC_METACLASS_$__TtC${module.length}${module}*`]
      : ['*']
    await writeFile(join(pkg, 'exports.txt'), `${exports.join('\n')}\n`)
    await writeFile(join(pkg, 'ios-minimum.txt'), `${config.ios!.minimum}\n`)
    await writeFile(join(pkg, 'facade-name.txt'), `${module}\n`)
    // The binary manifest adds NitroUIDev to the core only for the dev variant.
    await writeFile(join(pkg, 'variant.txt'), `${variant}\n`)
    await writeJson(join(entry, 'engine.json'), { key: engine.hash, inputs: engine.inputs })
  }

  // Content: rebuilt every run. main.hbc and NitroUIFramework.c come from one bundler run.
  context.log('ios: content (release bundle)')
  const contentStart = performance.now()
  const content = join(cache, 'content/ios')
  await rm(content, { recursive: true, force: true })
  await mkdir(join(content, 'res'), { recursive: true })
  await mkdir(join(content, 'derived'), { recursive: true })
  const bundle = iosBundleInvocation(context, content)
  await run(bundle.command, { cwd: bundle.cwd, log: log('content'), env: bundle.env })
  const bytecode = join(content, 'res/main.hbc')
  const frameworkSource = join(content, 'derived/NitroUIFramework.c')
  if (!existsSync(bytecode) || !existsSync(frameworkSource)) throw new Error('The bundler wrote no main.hbc or NitroUIFramework.c')
  const catalog = join(content, 'derived/NitroUIImages.xcassets')
  const images = existsSync(catalog) ? (await readdir(catalog)).filter((name) => name.endsWith('.imageset')) : []
  if (images.length > 0) {
    throw new Error(
      `The project has ${images.length} image asset(s) (${images.slice(0, 3).join(', ')}). They cannot go into the XCFramework yet: ` +
        "the renderer loads bundled images with UIImage(named:in: nil), that is from the app's main bundle only " +
        '(nitro-ui-renderer/Sources/NitroUIRenderer/Components/Image/BundledImage.swift), so a catalog inside the framework would never be found. ' +
        "What works today: ship the images inside the native apps (the main bundle on iOS, a drawable resource on Android) and load them by name with " +
        "new ImageLoader(async () => ({ resourceName: '<name>' })) from nitro-ui-renderer/hybrids. The docs page Known limits has an example.",
    )
  }
  const frameworkSourceBytes = await readFile(frameworkSource)
  const fingerprint = readFingerprint(await readFile(bytecode), frameworkSourceBytes)
  const frameworkSourceKey = sha256(frameworkSourceBytes)

  // The generated facade source in the staging package, rewritten only when its bytes change so Xcode keeps its
  // compiled facade otherwise. One file: the previous contract's file is replaced, not kept beside it.
  const generatedPath = join(pkg, 'facade', generated.path)
  for (const file of await readdir(join(pkg, 'facade'))) {
    if (file !== generated.path && file !== CONTRACT_FACADE_DIRECTORY && !existsSync(join(library, 'facade', file))) await rm(join(pkg, 'facade', file))
  }
  const staged = await stageContractFacade(pkg, contractModule?.directory)
  if (contractModule !== undefined) {
    context.log(`ios: contracts compiled in: ${staged.links} Swift files of ${contractModule.appleModule} linked into the facade${staged.changed ? ', generated files changed' : ''}`)
  }
  const generatedChanged = !existsSync(generatedPath) || (await readFile(generatedPath, 'utf8')) !== generated.text
  if (generatedChanged) await writeFile(generatedPath, generated.text)
  context.log(`ios: facade ${module} (key ${facadeKey.slice(0, 16)}, ${generatedChanged ? 'source rewritten' : 'source unchanged'})`)

  const reports: LayerReport[] = [
    { platform: 'ios', layer: 'content', target: '', key: '', hit: false, seconds: (performance.now() - contentStart) / 1000, steps: 'bundle + hermesc + shermes -emit-c' },
  ]
  context.log(formatReport(reports[0]!))

  // Every compile maps the home directory to ~ and the workspace to . (the cache, its staging copy and DerivedData
  // live inside the project), so the binary, its dSYM and #file name no path of this machine. Part of the engine key.
  const prefixMaps = await pathPrefixMaps({ workspace: context.normalize[0]!, home: homedir() }) // normalize[0]: the workspace root
  const assembled: { slice: Slice; framework: string }[] = []
  const sizes: IOSOutput['slices'] = {}
  const symbols: IOSSymbols['slices'] = {}
  const symbolsDirectory = join(context.out, SYMBOLS_DIRECTORY, 'ios')
  await rm(symbolsDirectory, { recursive: true, force: true })
  for (const slice of slices) {
    const { sdk, triple, directory } = SLICES[slice]
    const { engineMarker, facadeEntry, storedInterface, frameworkEntry, dsymName, engineHit, facadeStored, frameworkHit } = iosSliceCache({ entry, slice, module, fingerprint, facadeKey, frameworkSourceKey })
    let engineReport: LayerReport = { platform: 'ios', layer: 'engine', target: slice, key: engine.hash, hit: engineHit, steps: 'none' }
    let facadeReport: LayerReport = { platform: 'ios', layer: 'facade', target: slice, key: facadeKey, hit: facadeStored, steps: 'none' }
    let frameworkReport: LayerReport = { platform: 'ios', layer: 'framework', target: slice, key: fingerprint, hit: frameworkHit, steps: 'none' }
    if (!frameworkHit) {
      const products = join(derivedData, `Build/Products/Release-${sdk}`)
      const sourceInStaging = join(pkg, 'content/NitroUIFramework.c')
      const emitted = join(pkg, 'interface', `${module}.swiftinterface`)
      // Copy only on change: an unchanged C file keeps its timestamp, so Xcode does not recompile it.
      if (!(await sameBytes(frameworkSource, sourceInStaging))) await copyFile(frameworkSource, sourceInStaging)
      if (!facadeStored) {
        // The interface path is shared by the slices: force this slice's facade compile so it emits its own.
        await rm(emitted, { force: true })
        const now = new Date()
        await utimes(generatedPath, now, now)
      }
      await rm(join(products, `PackageFrameworks/${module}.framework`), { recursive: true, force: true }) // always link
      const buildLog = log(`build-${slice}`)
      context.log(`ios ${slice}: xcodebuild (log ${buildLog})`)
      const start = performance.now()
      const build = xcodebuildInvocation({ module, slice, derivedData, pkg, variant, prefixMaps })
      await run(build.command, { cwd: build.cwd, log: buildLog })
      const seconds = (performance.now() - start) / 1000
      const steps = countSteps(await readFile(buildLog, 'utf8'), module)
      const built = join(products, `PackageFrameworks/${module}.framework`)
      if (!existsSync(join(built, module))) throw new Error(`No framework binary at ${built}`)
      if (!facadeStored) {
        if (!existsSync(emitted)) throw new Error(`The facade interface was not emitted for ${slice}; delete ${entry} and run again.`)
        const target = interfaceTarget(await readFile(emitted, 'utf8'))
        if (target === undefined || !target.startsWith(triple.replace('-simulator', '')) || target.endsWith('-simulator') !== (slice === 'simulator')) {
          throw new Error(`The emitted facade interface is for ${target}, not the ${slice} slice; delete ${entry} and run again.`)
        }
        await mkdir(facadeEntry, { recursive: true })
        await copyFile(emitted, storedInterface)
      }
      const intermediates = join(derivedData, 'Build/Intermediates.noindex')
      const objects = (await run(['find', intermediates, '-path', `*Release-${sdk}*`, '-name', 'NitroUIFramework.o'])).trim().split('\n').filter(Boolean)
      const objectSize = objects.length === 1 ? (await stat(objects[0]!)).size : 0
      const frameworkCode = objects.length === 1 ? parseCodeSize(await run(['xcrun', 'llvm-size', objects[0]!])) : 0
      const facadeObjects = (await run(['find', intermediates, '-path', `*Release-${sdk}/${module}-t.build/Objects-normal/arm64/*.o`])).trim().split('\n').filter(Boolean)
      const facadeCode = facadeObjects.length === 0 ? 0 : parseCodeSize(await run(['xcrun', 'llvm-size', ...facadeObjects]))
      const dsym = join(products, dsymName)
      if (!existsSync(dsym)) throw new Error(`Xcode wrote no dSYM at ${dsym}; delete ${entry} and run again.`)
      await rm(frameworkEntry, { recursive: true, force: true })
      await mkdir(frameworkEntry, { recursive: true })
      await copyFile(join(built, module), join(frameworkEntry, module))
      await copyFile(join(built, 'Info.plist'), join(frameworkEntry, 'Info.plist'))
      await run(['cp', '-R', dsym, join(frameworkEntry, dsymName)])
      // dsymutil records the DerivedData path of the binary in the dSYM's relocation map; no flag reaches it.
      await neutralizeDsymRelocations(join(frameworkEntry, dsymName))
      await writeJson(join(frameworkEntry, 'framework.json'), { fingerprint, facade: facadeKey, frameworkSource: frameworkSourceKey, engine: engine.hash, slice, frameworkObject: objectSize, frameworkCode, facadeCode })
      if (!engineHit) await writeJson(engineMarker, { key: engine.hash, slice, seconds })
      const frameworkSteps = `${steps.framework ? 'CompileC NitroUIFramework.c' : 'no framework compile'}, ${steps.link ? 'Ld' : 'no link'}`
      engineReport = { ...engineReport, steps: steps.engine, seconds: engineHit ? undefined : seconds }
      facadeReport = { ...facadeReport, steps: steps.facade }
      frameworkReport = { ...frameworkReport, steps: frameworkSteps, seconds: engineHit ? seconds : undefined }
    }
    reports.push(engineReport, facadeReport, frameworkReport)
    for (const report of [engineReport, facadeReport, frameworkReport]) context.log(formatReport(report))

    // Assemble: binary, Info.plist, the facade's interface only (no binary .swiftmodule), and the content.
    const framework = join(cache, 'assemble', slice, `${module}.framework`)
    await rm(join(cache, 'assemble', slice), { recursive: true, force: true })
    await mkdir(join(framework, `Modules/${module}.swiftmodule`), { recursive: true })
    await copyFile(join(frameworkEntry, module), join(framework, module))
    // Strip local symbols before signing: exports (the facade, nuib_make_engine) and the UUID stay.
    await run(['strip', '-x', join(framework, module)])
    await copyFile(join(frameworkEntry, 'Info.plist'), join(framework, 'Info.plist'))
    await copyFile(storedInterface, join(framework, `Modules/${module}.swiftmodule/${triple}.swiftinterface`))
    await copyFile(bytecode, join(framework, 'main.hbc'))
    // Which variant this binary is: the pairing refuses an app that embeds the release one.
    await run(['plutil', '-replace', VARIANT_INFO_KEY, '-string', variant, join(framework, 'Info.plist')])
    // The dev variant records the dev server it tries at launch; the release variant carries no URL.
    const devServer = variant === 'dev' ? (context.devServer ?? 'http://localhost:8081') : undefined
    if (devServer !== undefined) await run(['plutil', '-replace', DEV_SERVER_INFO_KEY, '-string', devServer, join(framework, 'Info.plist')])
    // XML with sorted keys: a binary plist rewritten by plutil changes its byte order from run to run, and with it the
    // signature and the binary, so nuib dev ios could never tell that the host's build is the one installed.
    await run(['plutil', '-convert', 'xml1', join(framework, 'Info.plist')])
    await run(['codesign', '--force', '--sign', '-', framework])
    const markers = await checkSliceVariant(join(framework, module), join(framework, 'Info.plist'), variant, slice, devServer)
    context.log(`ios ${slice}: ${variant} variant checked (${VARIANT_INFO_KEY} ${variant}${devServer === undefined ? '' : `, ${DEV_SERVER_INFO_KEY} ${devServer}`}, ${markers} development strings)`)
    assembled.push({ slice, framework })
    const record = await readJson<{ frameworkObject: number; frameworkCode: number; facadeCode: number }>(join(frameworkEntry, 'framework.json'))
    sizes[directory] = {
      binary: (await stat(join(framework, module))).size,
      binaryUnstripped: (await stat(join(frameworkEntry, module))).size,
      frameworkObject: record?.frameworkObject ?? 0,
      frameworkCode: record?.frameworkCode ?? 0,
      facadeCode: record?.facadeCode ?? 0,
      bytecode: (await stat(bytecode)).size,
      interface: (await stat(storedInterface)).size,
    }
    // The dSYM beside the artifact; its UUID must be the shipped binary's.
    const uuid = parseMachOUuid(await run(['dwarfdump', '--uuid', join(framework, module)]))
    const dsymUuid = parseMachOUuid(await run(['dwarfdump', '--uuid', join(frameworkEntry, dsymName)]))
    if (uuid !== dsymUuid) throw new Error(`The ${slice} dSYM (${dsymUuid}) does not belong to its binary (${uuid}); delete ${frameworkEntry} and run again.`)
    const dsymPath = join(SYMBOLS_DIRECTORY, 'ios', directory, dsymName)
    await mkdir(join(symbolsDirectory, directory), { recursive: true })
    await run(['cp', '-R', join(frameworkEntry, dsymName), join(context.out, dsymPath)])
    symbols[directory] = { uuid, dsym: dsymPath }
    context.log(`ios ${slice}: stripped ${sizes[directory]!.binaryUnstripped} → ${sizes[directory]!.binary} bytes, UUID ${uuid}, dSYM ${dsymPath}`)
  }

  // The XCFramework inside a SwiftPM package: the consumer adds the package, one line.
  const wrapper = join(context.out, 'ios', config.name)
  const xcframework = join(wrapper, `${module}.xcframework`)
  await rm(wrapper, { recursive: true, force: true })
  await mkdir(wrapper, { recursive: true })
  await run(['xcodebuild', '-create-xcframework', ...assembled.flatMap((item) => ['-framework', item.framework]), '-output', xcframework], { log: log('xcframework') })
  await run(['find', xcframework, '-name', '*.swiftmodule', '-type', 'f', '-delete'])
  await writeFile(join(wrapper, 'Package.swift'), swiftPackageManifest(config.name, config.ios!.minimum, variant))

  context.log('ios: leak barrier')
  await run([join(library, 'scripts/check-facade-interface.sh'), xcframework], { log: log('barrier') })
  for (const { slice } of assembled) {
    const binary = join(xcframework, SLICES[slice].directory, `${module}.framework`, module)
    const symbols = (await run(['nm', '-gU', binary])).trim().split('\n').filter(Boolean)
    const engineLike = symbols.filter((line) => /hermes|facebook|jsi|margelo|nitro/i.test(line.split(' ').pop() ?? '')).length
    context.log(`ios ${slice}: ${symbols.length} exported symbols, ${engineLike} naming Hermes/JSI/Nitro`)
  }

  const modules = []
  // The contract library's module is in the binary only when it was compiled in.
  for (const name of entries.filter((entry) => entry.startsWith('app-') && (entry !== preparedContract?.wrapper || contractModule !== undefined))) {
    const directory = await wrapperModuleDirectory(native, name)
    if (directory === undefined) continue
    modules.push(await projectModule(directory, 'ios'))
  }
  context.log('ios: source map of main.hbc')
  const sourceMap = await writeBytecodeSourceMap({ project, cliDirectory: dirname(dirname(context.cli)), platform: 'ios', bytecode: await readFile(bytecode), bundlerMap: join(content, 'derived/main.hbc.map'), out: context.out })
  context.log(sourceMap.status === 'written' ? `ios: wrote ${sourceMap.path} and ${sourceMap.bundle}` : `ios: no source map: ${sourceMap.reason}`)
  const output: IOSOutput = {
    engine: engine.hash,
    framework: fingerprint,
    facade: facadeKey,
    module,
    swiftPackage: `ios/${config.name}`,
    slices: sizes,
    symbols: { slices: symbols, sourceMap },
  }
  return { output, reports, modules, toolchain, engineInputs: engine.inputs.length }
}

/**
 * The wrapper package: a local binary target, so the consumer adds the package directory and links one product.
 * Package, product, binary target, framework and module all carry the artifact's name.
 */
export function swiftPackageManifest(name: string, minimum: string, variant: Variant = 'release'): string {
  const note = variant === 'dev' ? '// The dev variant: same API, plus development loading. Use it through `nuib link --dev`; never ship it.\n' : ''
  return `// swift-tools-version: 5.9
// Written by nuib package. Add this directory as a local package and link the product "${name}"; then \`import ${name}\`.
${note}import PackageDescription

let package = Package(
  name: "${name}",
  platforms: [.iOS("${minimum}")],
  products: [.library(name: "${name}", targets: ["${name}"])],
  targets: [.binaryTarget(name: "${name}", path: "${name}.xcframework")]
)
`
}

