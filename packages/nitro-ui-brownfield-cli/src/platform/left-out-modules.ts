import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type ContractModule, contractModule } from './contract-module'

/**
 * The Nitro modules of the project that `nuib package` leaves out of the binary, decided here and nowhere else.
 *
 * Today that is the module of nitro-ui-brownfield-contract (decided by its package name), on the platforms of
 * [LEFT_OUT_PLATFORMS]: `nitro-ui prepare` lists it like any other module of the project, but the Android binary does
 * not compile the contracts' native code yet, so the Android step neither compiles nor registers it. The iOS binary
 * compiles it (platform/contract-module.ts). When no platform is left, this file goes.
 */
export type LeftOutModule = ContractModule

/** The platforms whose binary leaves the contract library's module out. */
export const LEFT_OUT_PLATFORMS: readonly ('ios' | 'android')[] = ['android']

/** The module in `directory` when `nuib package` leaves it out of the `platform` binary, else undefined. */
export function leftOutModule(directory: string, platform: 'ios' | 'android'): LeftOutModule | undefined {
  return LEFT_OUT_PLATFORMS.includes(platform) ? contractModule(directory) : undefined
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
 * The three files without the left-out modules, as nitro-ui prepare (0.6.1) writes them for a project without those
 * modules. Throws when a module is not where that format puts it, which means nitro-ui prepare changed its format.
 */
export function withoutAndroidModules(files: AndroidModuleFiles, leftOut: LeftOutModule[]): AndroidModuleFiles {
  const packages = JSON.parse(files.packages) as { modules: { directory: string; androidLibrary: string }[] }
  let { modulesCmake, onLoad } = files
  for (const module of leftOut) {
    const name = module.androidLibrary
    const start = modulesCmake.indexOf(`add_library(${name} STATIC)\n`)
    const endLine = `target_link_libraries(NitroUIRuntime PRIVATE ${name})\n`
    const end = modulesCmake.indexOf(endLine, start)
    const include = `#include <${name}/private/${name}OnLoad.hpp>\n`
    const call = `  margelo::nitro::${module.namespace}::registerAllNatives();\n`
    if (start < 0 || end < 0 || !onLoad.includes(include) || !onLoad.includes(call)) {
      throw new Error(`nitro-ui prepare listed the Nitro module ${name} in a format nuib package does not read (.nitro/android/modules.cmake, NitroUIAppOnLoad.cpp)`)
    }
    modulesCmake = modulesCmake.slice(0, start) + modulesCmake.slice(end + endLine.length)
    onLoad = onLoad.replace(include, '').replace(call, '')
    packages.modules = packages.modules.filter((entry) => entry.androidLibrary !== name)
  }
  return { packages: `${JSON.stringify(packages, undefined, 2)}\n`, modulesCmake, onLoad }
}

/**
 * Leaves the left-out modules out of the Android build: rewrites the three files of the prepared configuration
 * directory without them, before the packaging build reads it. nitro-ui prepare writes them again on its next run.
 * Returns the modules it left out.
 */
export async function leaveOutAndroidModules(configDirectory: string): Promise<LeftOutModule[]> {
  const paths = { packages: join(configDirectory, 'packages.json'), modulesCmake: join(configDirectory, 'modules.cmake'), onLoad: join(configDirectory, 'NitroUIAppOnLoad.cpp') }
  const packages = await readFile(paths.packages, 'utf8')
  const modules = (JSON.parse(packages) as { modules: { directory: string }[] }).modules
  const leftOut = modules.map((module) => leftOutModule(module.directory, 'android')).filter((module): module is LeftOutModule => module !== undefined)
  if (leftOut.length === 0) return []
  const files = withoutAndroidModules({ packages, modulesCmake: await readFile(paths.modulesCmake, 'utf8'), onLoad: await readFile(paths.onLoad, 'utf8') }, leftOut)
  for (const key of ['packages', 'modulesCmake', 'onLoad'] as const) await writeFile(paths[key], files[key])
  return leftOut
}
