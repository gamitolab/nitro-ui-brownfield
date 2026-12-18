import { existsSync, realpathSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { BrownfieldConfig } from './config'
import { run } from './process'

/** Everything a platform step needs to know about the run. */
export interface Context {
  project: string
  config: BrownfieldConfig
  /** Output directory: artifacts and manifest.json only. */
  out: string
  /** Cache directory (outside `out`): engine entries, framework objects, content work files, logs. */
  cache: string
  /** nitro-ui-brownfield (the library: facade, core, packaging scripts). */
  library: string
  /** nitro-ui-cli's entry, used to prepare and bundle the project. */
  cli: string
  bun: string
  /** Absolute paths replaced by `<root>` before hashing generated files. */
  normalize: string[]
  /** The dev variant only: the dev server URL the artifact records. Undefined for the release variant. */
  devServer?: string
  /**
   * A project with contracts only (contracts/generator.ts): `key` is the contract key, part of both platforms' facade
   * keys; `engineExclusions` are the folders of the installed contract library that hold generated code, which the
   * engine key does not read; `library` is the real directory of the contract library the generator wrote into, which
   * must be the copy nitro-ui prepare lists (platform/contract-module.ts). Undefined for a project without contracts,
   * whose keys are then what they always were.
   */
  contracts?: { key: string; engineExclusions: string[]; library: string }
  log: (line: string) => void
}

/**
 * The installed directory of a package, found by walking `node_modules` up from `from` (the way Node and Bun look up
 * a bare name), real path. A package's `exports` is not consulted, so one that does not export `./package.json` is
 * still found.
 */
export function packageDirectory(name: string, from: string): string {
  let directory = resolve(from)
  for (;;) {
    const candidate = join(directory, 'node_modules', name)
    if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate)
    const parent = dirname(directory)
    if (parent === directory) break
    directory = parent
  }
  throw new Error(`${name} is not installed in ${from}; add it to the project's dependencies and run bun install.`)
}

export async function packageVersion(directory: string): Promise<{ name: string; version: string }> {
  const json = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')) as { name: string; version: string }
  return { name: json.name, version: json.version }
}

/**
 * The Nitro UI version installed for the project: nitro-ui-runtime's, resolved through nitro-ui-cli as the
 * packaging does. Throws when either is not installed.
 */
export async function installedNitroUIVersion(project: string): Promise<string> {
  return (await packageVersion(packageDirectory('nitro-ui-runtime', packageDirectory('nitro-ui-cli', project)))).version
}

/** `nitro-ui prepare`: writes the project's `.nitro` tree (native packages, Android config). */
export async function prepare(context: Context, logFile: string): Promise<void> {
  await run([context.bun, context.cli, 'prepare'], { cwd: context.project, log: logFile })
}

export function requirePrepared(path: string, what: string): void {
  if (!existsSync(path)) throw new Error(`${what} is missing at ${path}; nitro-ui prepare did not write it.`)
}

/** The project's own Nitro modules (from their nitro.json), as the engine compiles them in. */
export async function projectModule(directory: string, platform: 'ios' | 'android') {
  const nitro = JSON.parse(await readFile(join(directory, 'nitro.json'), 'utf8')) as {
    apple?: { moduleName?: string }
    android?: { cxxLibName?: string }
  }
  const { name, version } = await packageVersion(directory)
  const module = platform === 'ios' ? nitro.apple?.moduleName : nitro.android?.cxxLibName
  return { name: module ?? name, package: name, version }
}

/** Nitro modules every engine carries, from the Nitro UI packages. */
export const BUILTIN_MODULES = [
  { name: 'NitroUICore', package: 'nitro-ui-core' },
  { name: 'NitroUINetworking', package: 'nitro-networking' },
  { name: 'NitroUIRenderer', package: 'nitro-ui-renderer' },
  { name: 'NitroUINavigation', package: 'nitro-ui-navigation' },
]

/** What nitro-ui prepare writes for a platform: the file `nuib package` reads first. */
const PREPARED = {
  ios: { file: '.nitro/native/nitro-core', what: 'The prepared native packages', label: 'iOS', key: 'ios.project', fallback: 'ios/NitroUI.xcodeproj', native: "your iOS app's Xcode project" },
  android: { file: '.nitro/android/paths.properties', what: 'The prepared Android configuration', label: 'Android', key: 'android.project', fallback: 'android', native: "your Android app's Gradle project" },
} as const

/**
 * Checks that nitro-ui prepare wrote `platform` and returns the path it checked. Nitro UI prepares a platform only
 * when app.json's `ios.project` / `android.project` (defaults `ios/NitroUI.xcodeproj`, `android`) names an existing
 * directory; a React project beside a native app points them at it. When that directory is missing, the error says so.
 */
export async function requirePreparedPlatform(project: string, platform: 'ios' | 'android'): Promise<string> {
  const prepared = PREPARED[platform]
  const path = join(project, prepared.file)
  if (existsSync(path)) return path
  let configured: string | undefined
  try {
    const app = JSON.parse(await readFile(join(project, 'app.json'), 'utf8')) as Record<string, { project?: unknown } | undefined>
    const value = app[platform]?.project
    if (typeof value === 'string') configured = value
  } catch {
    // No app.json: Nitro UI's defaults apply.
  }
  const native = resolve(project, configured ?? prepared.fallback)
  if (!existsSync(native)) {
    throw new Error(
      `nitro-ui prepare did not prepare ${prepared.label}: it prepares a platform only when app.json's ${prepared.key} names an existing directory, and ${native} does not exist. ` +
        `Point ${prepared.key} at ${prepared.native} (or create that directory), then run nuib package again.`,
    )
  }
  requirePrepared(path, prepared.what)
  return path
}
