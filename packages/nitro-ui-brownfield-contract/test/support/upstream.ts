/**
 * Where the tests find the upstream packages they run: `nitro-core` (a dependency of this package), and Nitro UI's
 * CLI with the nitrogen it depends on. This package does not depend on the CLI, so it is resolved from the first
 * place of the repository that installs it: this package, the repository root, or an example project. Nothing is
 * read from a fixed `node_modules` layout. When a package is not installed, its constant is undefined and
 * `UPSTREAM_MISSING` says which, so the tests that need it skip with that reason.
 */
import { existsSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

export const PKG = join(import.meta.dir, '..', '..')
const REPO = join(PKG, '..', '..')

/** The directory of an installed package as seen from `from`, or undefined when it does not resolve there. */
function packageDirectory(name: string, from: string): string | undefined {
  try {
    return dirname(createRequire(join(from, 'package.json')).resolve(`${name}/package.json`))
  } catch {
    return undefined
  }
}

function exampleProjects(): string[] {
  const examples = join(REPO, 'examples')
  if (!existsSync(examples)) return []
  const level = (dir: string) => readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== 'node_modules').map((e) => join(dir, e.name))
  return level(examples).flatMap((dir) => [dir, ...level(dir)]).filter((dir) => existsSync(join(dir, 'package.json')))
}

const first = (name: string, places: readonly string[]) => places.map((place) => packageDirectory(name, place)).find((dir) => dir !== undefined)

/** `nitro-core`, as this package resolves it. */
export const NITRO_CORE = packageDirectory('nitro-core', PKG)
/** Nitro UI's CLI (`nitro-ui-cli`). */
export const FRAMEWORK_CLI = first('nitro-ui-cli', [PKG, REPO, ...exampleProjects()])
/** The nitrogen that `nitro-ui prepare` runs: the CLI's own dependency. */
const NITROGEN_DIR = FRAMEWORK_CLI === undefined ? packageDirectory('nitrogen', PKG) : (packageDirectory('nitrogen', FRAMEWORK_CLI) ?? packageDirectory('nitrogen', PKG))
export const NITROGEN = NITROGEN_DIR === undefined ? undefined : join(NITROGEN_DIR, 'bin', 'nitrogen.js')

const missing = [
  ...(NITRO_CORE === undefined ? ['nitro-core'] : []),
  ...(FRAMEWORK_CLI === undefined ? ['nitro-ui-cli'] : []),
  ...(NITROGEN === undefined ? ['nitrogen'] : []),
]

/** Undefined when every upstream package resolves; otherwise the reason the tests that need them skip. */
export const UPSTREAM_MISSING = missing.length === 0 ? undefined : `${missing.join(', ')} not installed (run bun install at the repository root)`
