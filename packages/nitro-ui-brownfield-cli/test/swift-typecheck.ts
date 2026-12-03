import { mkdtemp, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const facade = join(import.meta.dir, '../../nitro-ui-brownfield/facade')

/**
 * True when `xcrun --find <tool>` finds the tool: macOS with Xcode. A system without xcrun (Linux) is "not
 * available", never an error: Bun.spawnSync throws when the executable is missing.
 */
export function xcodeTool(tool: string): boolean {
  try {
    return Bun.spawnSync(['xcrun', '--find', tool], { stdout: 'ignore', stderr: 'ignore' }).exitCode === 0
  } catch {
    return false
  }
}

/**
 * Typechecks generated Swift files, one at a time, with the library's facade sources and the facade target's flags
 * (scripts/ios/binary-package.swift): the module the generated file is compiled into. Returns each file's errors
 * (empty when it compiles), or 'unavailable' without Xcode.
 */
export async function typecheckSwift(texts: string[]): Promise<string[] | 'unavailable'> {
  if (!xcodeTool('swiftc')) return 'unavailable'
  const sources = (await readdir(facade)).filter((name) => name.endsWith('.swift')).map((name) => join(facade, name))
  const directory = await mkdtemp(join(tmpdir(), 'nuib-swift-'))
  const results: string[] = []
  for (const [index, text] of texts.entries()) {
    const file = join(directory, `Generated${index}.swift`)
    await writeFile(file, text)
    const flags = ['-swift-version', '5', '-strict-concurrency=minimal', '-enable-upcoming-feature', 'InternalImportsByDefault', '-enable-library-evolution', '-package-name', 'nuib']
    const target = ['-sdk', 'iphonesimulator']
    const command = ['xcrun', ...target, 'swiftc', '-typecheck', '-parse-as-library', '-module-name', 'ShopReact', '-target', 'arm64-apple-ios16.0-simulator', ...flags, ...sources, file]
    const result = Bun.spawnSync(command, { stdout: 'pipe', stderr: 'pipe' })
    const errors = `${result.stdout}${result.stderr}`.split('\n').filter((line) => line.includes('error:'))
    results.push(errors.join('\n'))
  }
  return results
}
