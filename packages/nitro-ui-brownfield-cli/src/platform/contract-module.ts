import { existsSync, readFileSync } from 'node:fs'
import { readdir, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { CONTRACT_PACKAGE } from '../contracts/generator'

/**
 * The Nitro module of nitro-ui-brownfield-contract, as `nitro-ui prepare` lists it among the project's modules.
 *
 * On iOS it is never linked from the package nitro-ui prepare writes for it: for a project with contracts the binary
 * manifest (scripts/ios/binary-package.swift in nitro-ui-brownfield) compiles it into the binary from its own targets,
 * and for a project without contracts there is nothing to compile (the library ships no contract code: its Nitro core
 * needs the code the generator writes).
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
