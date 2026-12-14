import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * The library's generator of the module setup (`scripts/android/module-setup.mjs` in nitro-ui-brownfield): the
 * Kotlin object that sets up the Nitro modules Nitro UI ties to `NitroActivity`. The library's Gradle build runs
 * that script and compiles its output; `nuib package` imports the same file from the installed library for the
 * text, which is part of the facade's key, and for the warnings, which it prints.
 */
export async function moduleSetupOf(library: string, configDirectory: string): Promise<{ path: string; text: string; warnings: string[] }> {
  const script = join(library, MODULE_SETUP_SCRIPT)
  // Library versions up to 0.1.1 have no such script: a newer CLI next to one of them would fail on the import.
  if (!existsSync(script)) {
    throw new Error(
      `The installed nitro-ui-brownfield (${installedVersion(library)}, ${library}) has no ${MODULE_SETUP_SCRIPT}, which this nitro-ui-brownfield-cli needs to package for Android. ` +
        'Versions after 0.1.1 have it: install the nitro-ui-brownfield version with the same number as nitro-ui-brownfield-cli.',
    )
  }
  const generator = (await import(pathToFileURL(script).href)) as {
    moduleSetupOf(configDirectory: string): { path: string; text: string; warnings: string[] }
  }
  return generator.moduleSetupOf(configDirectory)
}

/** The script in the library package, relative to it. */
export const MODULE_SETUP_SCRIPT = 'scripts/android/module-setup.mjs'

function installedVersion(library: string): string {
  try {
    const version = (JSON.parse(readFileSync(join(library, 'package.json'), 'utf8')) as { version?: unknown }).version
    return typeof version === 'string' ? `version ${version}` : 'version unknown'
  } catch {
    return 'version unknown'
  }
}
