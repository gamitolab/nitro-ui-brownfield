import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * The library's generator of the module setup (`scripts/android/module-setup.mjs` in nitro-ui-brownfield): the
 * Kotlin object that sets up the Nitro modules Nitro UI ties to `NitroActivity`. The library's Gradle build runs
 * that script and compiles its output; `nuib package` imports the same file from the installed library for the
 * text, which is part of the facade's key, and for the warnings, which it prints.
 */
export async function moduleSetupOf(library: string, configDirectory: string): Promise<{ path: string; text: string; warnings: string[] }> {
  const generator = (await import(pathToFileURL(join(library, 'scripts/android/module-setup.mjs')).href)) as {
    moduleSetupOf(configDirectory: string): { path: string; text: string; warnings: string[] }
  }
  return generator.moduleSetupOf(configDirectory)
}
