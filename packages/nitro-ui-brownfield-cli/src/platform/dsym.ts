import { existsSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * dsymutil writes `Contents/Resources/Relocations/<arch>/<binary>.yml` into a dSYM with the absolute path of the
 * binary it read (`binary-path:`, here inside DerivedData under the project). No compiler flag reaches it, so the path
 * is replaced by the binary's name; the relocations themselves are kept. Returns the number of files rewritten.
 */
export async function neutralizeDsymRelocations(dsym: string): Promise<number> {
  const root = join(dsym, 'Contents/Resources/Relocations')
  if (!existsSync(root)) return 0
  let rewritten = 0
  for (const entry of await readdir(root, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.yml')) continue
    const file = join(entry.parentPath, entry.name)
    const text = await readFile(file, 'utf8')
    const neutral = text.replace(/^(binary-path:\s*)'([^']*)'/m, (_, key: string, path: string) => `${key}'${path.split('/').pop()}'`)
    if (neutral !== text) {
      await writeFile(file, neutral)
      rewritten++
    }
  }
  return rewritten
}
