import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

/**
 * The patch files Bun applies to installed packages (`patchedDependencies`), declared by the project's package.json
 * or by one above it (a workspace root), as inputs of the engine key. An installed package counts in the key by its
 * name and version only, so a patch that changes while the version stays would otherwise leave the key as it was and
 * the cached engine would be the one built from the old sources.
 */
export async function patchFiles(project: string, stopAt?: string): Promise<{ label: string; path: string }[]> {
  const files: { label: string; path: string }[] = []
  let directory = resolve(project)
  while (true) {
    const declared = await patchedDependencies(join(directory, 'package.json'))
    for (const [key, file] of Object.entries(declared).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      const path = resolve(directory, file)
      if (existsSync(path) && !files.some((entry) => entry.label === `patch ${key}`)) files.push({ label: `patch ${key}`, path })
    }
    const parent = dirname(directory)
    if (parent === directory || directory === stopAt) return files
    directory = parent
  }
}

async function patchedDependencies(packageJson: string): Promise<Record<string, string>> {
  try {
    const json = JSON.parse(await readFile(packageJson, 'utf8')) as { patchedDependencies?: unknown }
    const declared = json.patchedDependencies
    if (declared === null || typeof declared !== 'object') return {}
    return Object.fromEntries(Object.entries(declared).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  } catch {
    return {}
  }
}
