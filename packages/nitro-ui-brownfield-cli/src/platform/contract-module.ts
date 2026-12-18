import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { readdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { CONTRACT_PACKAGE } from '../contracts/generator'

/**
 * The Nitro module of nitro-ui-brownfield-contract, as `nitro-ui prepare` lists it among the project's modules, and
 * what each binary does with it, decided here and nowhere else.
 *
 * A project with contracts: both binaries compile it in. iOS compiles it into the binary's one public module from the
 * binary manifest's own targets (scripts/ios/binary-package.swift in nitro-ui-brownfield), never from the package
 * nitro-ui prepare writes for it (iosContractModule); Android compiles the library as the packaging build's fourth
 * Gradle project, and the module's C++ joins `libNitroUIRuntime.so` as nitro-ui prepare wires it (androidContractModule).
 * A project without contracts: neither binary carries it, because there is no generated code to compile (the
 * library's Nitro core needs the code the generator writes). iOS does not link it; Android strips it from the
 * prepared files (applyAndroidContractModule).
 */
export interface ContractModule {
  /** The module's package directory, as nitro-ui prepare resolved it (a real path). */
  directory: string
  /** `apple.moduleName` of its nitro.json: the SwiftPM product and the header directory of its autolinking. */
  appleModule: string
  /** The package nitro-ui prepare writes for it in `.nitro/native`. */
  wrapper: string
  /** `cxxNamespace` of its nitro.json, joined with `::`. */
  namespace: string
  /** `android.cxxLibName` of its nitro.json. */
  androidLibrary: string
}

/** The module in `directory` when it is the contract library's (decided by the package name), else undefined. */
export function contractModule(directory: string): ContractModule | undefined {
  const manifest = join(directory, 'package.json')
  if (!existsSync(manifest)) return undefined
  if ((JSON.parse(readFileSync(manifest, 'utf8')) as { name?: unknown }).name !== CONTRACT_PACKAGE) return undefined
  const nitro = JSON.parse(readFileSync(join(directory, 'nitro.json'), 'utf8')) as {
    cxxNamespace: string[]
    apple: { moduleName: string }
    android: { cxxLibName: string }
  }
  return {
    directory,
    appleModule: nitro.apple.moduleName,
    wrapper: `app-${nitro.apple.moduleName.toLowerCase()}`,
    namespace: nitro.cxxNamespace.join('::'),
    androidLibrary: nitro.android.cxxLibName,
  }
}

/**
 * The package directory of a module package nitro-ui prepare wrote in `.nitro/native` (a copy of the module's
 * Package.swift next to links into the module's folder), or undefined when it holds no link.
 */
export async function wrapperModuleDirectory(native: string, wrapper: string): Promise<string | undefined> {
  const links = await readdir(join(native, wrapper))
  const target = links.find((link) => link !== 'Package.swift')
  return target === undefined ? undefined : dirname(await realpath(join(native, wrapper, target)))
}

/**
 * `found` (the prepared contract module, or what stands for it) when the project has contracts, undefined without.
 * `generated` is the real directory of the contract library the generator wrote the project's contracts into
 * (`contracts.library.real`), undefined for a project without contracts. Throws when the project has contracts and
 * nitro-ui prepare listed no contract module: the binary would carry none of their code while the manifest lists them.
 * Throws as well when it listed another copy of the library than the one the generator wrote into (a nested copy next
 * to a hoisted one, say): the binary would compile that copy, with stale or missing generated code.
 */
export function contractModuleToCompile<T extends { directory: string }>(found: T | undefined, generated: string | undefined): T | undefined {
  if (generated === undefined) return undefined
  if (found === undefined) {
    throw new Error(`The project has contracts, but nitro-ui prepare listed no Nitro module of ${CONTRACT_PACKAGE}: declare it in the project's dependencies and install`)
  }
  const listed = realpathSync(found.directory)
  const written = realpathSync(generated)
  if (listed !== written) {
    throw new Error(
      `nitro-ui prepare listed the Nitro module of ${CONTRACT_PACKAGE} in ${listed}, but the contracts were generated into ${written}: ` +
        `the binary would compile a copy without the project's generated code. Keep one copy of ${CONTRACT_PACKAGE} in the project (remove the other install) and install again`,
    )
  }
  return found
}

/** The contract library's module among the module packages (`app-*`) of `.nitro/native`, or undefined. */
export async function preparedContractModule(native: string, entries: string[]): Promise<ContractModule | undefined> {
  for (const name of entries.filter((entry) => entry.startsWith('app-'))) {
    const directory = await wrapperModuleDirectory(native, name)
    const module = directory === undefined ? undefined : contractModule(directory)
    if (module !== undefined) return module
  }
  return undefined
}

/**
 * The app-facing Swift of the contract library that the binary compiles into its one public module, relative to the
 * library, each folder with the prefix of the links that stage it: the fixed runtime, the binding to the base, and
 * the app-facing code the generator writes for the project's contracts.
 */
export const CONTRACT_FACADE_SOURCES = [
  { directory: 'ios/Sources/NitroBrownfieldContract', prefix: 'ContractRuntime+' },
  { directory: 'ios/Base', prefix: 'ContractBase+' },
  { directory: 'generated/swift/facade', prefix: 'Contract+' },
] as const

/** The folder of the staging package's `facade/` that holds the links to the contract library's app-facing Swift. */
export const CONTRACT_FACADE_DIRECTORY = 'contract'

/**
 * The links that put the contract library's app-facing Swift into the facade target, as `name -> target`, sorted by
 * name. Each name carries its folder's prefix: one Swift module may not compile two files with the same name, and
 * the library's facade, the contract runtime and a contract (a generated file is named after its contract) would
 * otherwise be free to share one.
 */
export async function contractFacadeLinks(library: string): Promise<{ name: string; target: string }[]> {
  const links: { name: string; target: string }[] = []
  for (const { directory, prefix } of CONTRACT_FACADE_SOURCES) {
    const folder = join(library, directory)
    if (!existsSync(folder)) continue
    for (const file of (await readdir(folder)).filter((name) => name.endsWith('.swift')).sort()) links.push({ name: `${prefix}${file}`, target: join(folder, file) })
  }
  return links.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

/**
 * Every file of the contract library the binary compiles that the generator or nitrogen writes, relative to the
 * library, sorted: when this list changes, the binary manifest has to be read again (Xcode keeps the targets' file
 * lists of the last manifest it read).
 */
export async function contractGeneratedFiles(library: string): Promise<string[]> {
  const found: string[] = []
  const visit = async (relative: string) => {
    const path = join(library, relative)
    if (!existsSync(path)) return
    for (const entry of (await readdir(path, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (entry.isDirectory()) await visit(`${relative}/${entry.name}`)
      else found.push(`${relative}/${entry.name}`)
    }
  }
  await visit('generated/swift')
  await visit('nitrogen/generated/apple')
  await visit('nitrogen/generated/shared')
  return found
}

/**
 * The iOS decision: the contract library's module as nitro-ui prepare listed it (`prepared`), which the staging
 * package never links or registers from its prepared package, and the same module when the binary compiles it in
 * (`compiledIn`): for a project with contracts only, `generated` being the library the generator wrote into
 * (contractModuleToCompile).
 */
export async function iosContractModule(native: string, entries: string[], generated: string | undefined): Promise<{ prepared?: ContractModule; compiledIn?: ContractModule }> {
  const prepared = await preparedContractModule(native, entries)
  return { prepared, compiledIn: contractModuleToCompile(prepared, generated) }
}

/** The three files of `.nitro/android` that bring a project module into the Android build. */
export interface AndroidModuleFiles {
  /** `packages.json`: its `modules` list gives `:runtime` the module's Kotlin and its `android/nitro-ui.gradle`. */
  packages: string
  /** `modules.cmake`: the module's native library, linked into `libNitroUIRuntime.so`. */
  modulesCmake: string
  /** `NitroUIAppOnLoad.cpp`: registers the module's JNI natives when the library loads. */
  onLoad: string
}

/**
 * The three files without `module`, as nitro-ui prepare (0.6.1) writes them for a project without it. Throws when the
 * module is not where that format puts it, which means nitro-ui prepare changed its format.
 */
export function withoutAndroidModule(files: AndroidModuleFiles, module: ContractModule): AndroidModuleFiles {
  const packages = JSON.parse(files.packages) as { modules: { directory: string; androidLibrary: string }[] }
  const name = module.androidLibrary
  const start = files.modulesCmake.indexOf(`add_library(${name} STATIC)\n`)
  const endLine = `target_link_libraries(NitroUIRuntime PRIVATE ${name})\n`
  const end = files.modulesCmake.indexOf(endLine, start)
  const include = `#include <${name}/private/${name}OnLoad.hpp>\n`
  const call = `  margelo::nitro::${module.namespace}::registerAllNatives();\n`
  if (start < 0 || end < 0 || !files.onLoad.includes(include) || !files.onLoad.includes(call)) {
    throw new Error(`nitro-ui prepare listed the Nitro module ${name} in a format nuib package does not read (.nitro/android/modules.cmake, NitroUIAppOnLoad.cpp)`)
  }
  packages.modules = packages.modules.filter((entry) => entry.androidLibrary !== name)
  return {
    packages: `${JSON.stringify(packages, undefined, 2)}\n`,
    modulesCmake: files.modulesCmake.slice(0, start) + files.modulesCmake.slice(end + endLine.length),
    onLoad: files.onLoad.replace(include, '').replace(call, ''),
  }
}

/** The Android decision for the contract library's module: at most one of the two is set. */
export interface AndroidContractModule {
  /** A project without contracts: the module the prepared files no longer list, so nothing of the library is compiled. */
  stripped?: ContractModule
  /** A project with contracts: the library's directory, which the packaging build compiles as its fourth Gradle project. */
  contractLibrary?: string
}

/**
 * The Android decision for the modules of the prepared `packages.json`, read without changing anything (`--plan`
 * uses it as is). `generated`: the library the generator wrote into, undefined without contracts. Throws when the
 * project has contracts and nitro-ui prepare listed no contract module, or another copy (contractModuleToCompile).
 */
export function androidContractModule(modules: { directory: string }[], generated: string | undefined): AndroidContractModule {
  const found = modules.map((module) => contractModule(module.directory)).find((module) => module !== undefined)
  if (generated === undefined) return found === undefined ? {} : { stripped: found }
  return { contractLibrary: contractModuleToCompile(found, generated)!.directory }
}

/**
 * Applies the Android decision (androidContractModule) to the prepared configuration directory, before the packaging
 * build reads it: a stripped module leaves its three files, which nitro-ui prepare writes again on its next run; a
 * compiled-in module stays as prepare wrote it. Returns the decision.
 */
export async function applyAndroidContractModule(configDirectory: string, generated: string | undefined): Promise<AndroidContractModule> {
  const paths = { packages: join(configDirectory, 'packages.json'), modulesCmake: join(configDirectory, 'modules.cmake'), onLoad: join(configDirectory, 'NitroUIAppOnLoad.cpp') }
  const packages = await readFile(paths.packages, 'utf8')
  const decision = androidContractModule((JSON.parse(packages) as { modules: { directory: string }[] }).modules, generated)
  if (decision.stripped === undefined) return decision
  const files = withoutAndroidModule({ packages, modulesCmake: await readFile(paths.modulesCmake, 'utf8'), onLoad: await readFile(paths.onLoad, 'utf8') }, decision.stripped)
  for (const key of ['packages', 'modulesCmake', 'onLoad'] as const) await writeFile(paths[key], files[key])
  return decision
}
