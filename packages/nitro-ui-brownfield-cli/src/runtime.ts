// What the CLI needs from the JavaScript runtime. nuib's bin runs on Node (24 or newer) and on Bun. Some commands still
// run code that uses Bun's own APIs; they need Bun as the runtime and say so in one line instead of failing deep inside.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Commands that must run on Bun. The build (scripts/build.ts) computes the commands that reach Bun-only code (its
 * allow list, empty now) or a module that loads Nitro UI's TypeScript sources in process (its BUN_LOADERS:
 * publish/sourcemap.ts, which the packaging path calls), and fails when this list differs, so it cannot go stale.
 */
export const BUN_RUNTIME_COMMANDS: readonly string[] = ['dev', 'link', 'package', 'unlink']

export const BUN_RUNTIME_REASON = 'it runs the Nitro UI CLI and bundler, which run only on Bun'

/** Prints one line and returns true when `command` needs Bun as the runtime and this process is not Bun. */
export function bunRequired(command: string, isBun = process.versions.bun !== undefined, print: (line: string) => void = console.error): boolean {
  if (isBun || !BUN_RUNTIME_COMMANDS.includes(command)) return false
  print(`nuib ${command}: Bun is required (https://bun.sh): ${BUN_RUNTIME_REASON}. Run it as: bunx --bun nuib ${command}`)
  return true
}

/** The version in this package's package.json (one directory up from both src/ and dist/). */
export async function cliVersion(): Promise<string> {
  const manifest = JSON.parse(await readFile(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as { version: string }
  return manifest.version
}
