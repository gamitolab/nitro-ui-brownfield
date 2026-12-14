import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SourceMapRecord } from '../manifest'
import { run } from '../process'
import { packageDirectory } from '../project'
import { SYMBOLS_DIRECTORY } from './symbols'

/**
 * The source map of the app bytecode (`main.hbc`), written beside the artifact.
 *
 * Two maps can describe the packaged bytecode, and this step keeps the better one it can prove:
 *
 * 1. The bundler's own map. Since Nitro UI 0.6 a release bundle can write one (`--sourcemap-output`, and the Xcode
 *    and Gradle builds always do): Hermes offsets composed with rolldown's chunk maps, so a frame resolves to the
 *    line and column of the original source file, whose text is embedded as `sourcesContent`. The packaging passes
 *    its path as [SourceMapInput.bundlerMap].
 * 2. A map of the bundled app JS (`main.js`), which this step builds itself: bytecode offsets → line and column of
 *    `main.js`. The bundle is not minified and keeps rolldown's `//#region <file>` markers, so a mapped line still
 *    names its source file ([originalFile]).
 *
 * Either way the step first regenerates the app JS with the bundler's own split function and compiles it with the
 * release flags plus `-output-source-map` (which does not change the bytecode hermesc writes: same bytes with and
 * without it). A map is kept only if that bytecode is byte-identical to the packaged `main.hbc`; otherwise the record
 * says why there is no map, and packaging never fails for it. The bundler's map must also carry the same Hermes
 * function offsets as the regenerated one, which ties it to that bytecode; if not, the map of `main.js` is kept.
 * `main.js` is always written next to the map.
 *
 * The React framework is compiled to C, not to bytecode: its frames are native code, symbolicated with the dSYM or
 * the unstripped `.so`.
 *
 * Fragile on purpose and checked: `splitStaticFramework` is not an exported entry of nitro-ui-bundler (it is
 * imported by file path) and the compiler flags repeat those of its release.ts. Any drift shows as a bytecode
 * mismatch, never as a wrong map.
 */
export const HERMES_RELEASE_FLAGS = ['-O', '-g0', '-Xes6-block-scoping', '-Xasync-generators']

export interface SourceMapInput {
  project: string
  /** nitro-ui-cli's directory: the bundler and Hermes are resolved from it, as the packaging does. */
  cliDirectory: string
  platform: 'ios' | 'android'
  /** The bytecode inside the artifact. */
  bytecode: Buffer
  /** The map the bundler wrote in the run that produced [bytecode], when the build keeps one. */
  bundlerMap?: string
  out: string
}

type Split = (entry: string, options: Record<string, unknown>) => Promise<{ framework: string; app: string }>

export const sha256Hex = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')

export async function writeBytecodeSourceMap(input: SourceMapInput): Promise<SourceMapRecord> {
  const scratch = await mkdtemp(join(tmpdir(), 'nuib-sourcemap-'))
  try {
    const bundler = packageDirectory('nitro-ui-bundler', input.cliDirectory)
    // nitro-hermes ships its compilers in a per-host package and exports their paths; there is no bin/ of its own.
    const { hermescPath } = (await import(join(packageDirectory('nitro-hermes', bundler), 'src/index.ts'))) as { hermescPath: string }
    const splitModule = join(bundler, 'src/staticFramework.ts')
    if (!existsSync(splitModule)) return { status: 'unavailable', reason: `nitro-ui-bundler has no src/staticFramework.ts (${bundler}); the app JS cannot be regenerated` }
    const { splitStaticFramework } = (await import(splitModule)) as { splitStaticFramework: Split }
    const { readAppConfig } = (await import(join(input.cliDirectory, 'src/appConfig.ts'))) as {
      readAppConfig: (root: string) => Promise<{ entry: string; reactCompiler: boolean; bundler?: { plugins?: unknown[] } }>
    }
    const config = await readAppConfig(input.project)
    const entry = join(input.project, config.entry)
    // The same options as bundleStaticFramework's; generated assets go to scratch, never over the packaged ones.
    const assets = input.platform === 'ios' ? { assetCatalog: join(scratch, 'images.xcassets') } : { androidAssetsDirectory: join(scratch, 'assets') }
    // Rolldown resolves and names modules relative to the working directory; the packaging bundles from the project.
    const cwd = process.cwd()
    process.chdir(input.project)
    let split: Awaited<ReturnType<Split>>
    try {
      // The packaging bundles with the app's reactCompiler setting and bundler plugins (nitro-ui-cli bundleApp.ts); the
      // regenerated JS must too.
      const appPlugins = { root: input.project, entries: config.bundler?.plugins ?? [] }
      split = await splitStaticFramework(entry, { ...assets, mode: 'production', platform: input.platform, reactCompiler: config.reactCompiler, appPlugins })
    } finally {
      process.chdir(cwd)
    }
    await writeFile(join(scratch, 'main.js'), split.app)
    await run([hermescPath, ...HERMES_RELEASE_FLAGS, '-emit-binary', '-output-source-map', '-out', 'main.hbc', 'main.js'], { cwd: scratch })
    const regenerated = await readFile(join(scratch, 'main.hbc'))
    if (!regenerated.equals(input.bytecode)) {
      return {
        status: 'unavailable',
        reason: `the regenerated bytecode (${regenerated.length} bytes, sha256 ${sha256Hex(regenerated).slice(0, 12)}) differs from the packaged main.hbc (${input.bytecode.length} bytes, sha256 ${sha256Hex(input.bytecode).slice(0, 12)}), so a map of it would not describe the shipped bytecode`,
      }
    }
    const regeneratedMap = JSON.parse(await readFile(join(scratch, 'main.hbc.map'), 'utf8')) as Record<string, unknown>
    // The bundler's map is kept only when it describes this same compilation: Hermes records the bytecode offset of
    // every function in the map, so equal offsets tie it to the bytecode that was just proven identical.
    const bundlerMap = await readBundlerMap(input.bundlerMap, regeneratedMap.x_hermes_function_offsets)
    const map = bundlerMap ?? { ...regeneratedMap, sources: ['main.js'], sourcesContent: [split.app] }
    const directory = join(SYMBOLS_DIRECTORY, input.platform)
    await mkdir(join(input.out, directory), { recursive: true })
    const path = join(directory, 'main.hbc.map')
    const bundle = join(directory, 'main.js')
    await writeFile(join(input.out, bundle), split.app)
    await writeFile(join(input.out, path), JSON.stringify({ ...map, file: 'main.hbc' }))
    return { status: 'written', path, bundle, bytecodeSha256: sha256Hex(input.bytecode) }
  } catch (error) {
    return { status: 'unavailable', reason: `the app JS could not be regenerated: ${(error as Error).message.split('\n')[0]}` }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/**
 * The bundler's map, or undefined when the build kept none, it is not a source map with mappings, or its Hermes
 * function offsets differ from `functionOffsets` (those of the bytecode it must describe).
 */
export async function readBundlerMap(path: string | undefined, functionOffsets: unknown): Promise<Record<string, unknown> | undefined> {
  if (path === undefined || functionOffsets === undefined || !existsSync(path)) return undefined
  try {
    const map: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (typeof map !== 'object' || map === null) return undefined
    const { mappings, sources, x_hermes_function_offsets: offsets } = map as { mappings?: unknown; sources?: unknown; x_hermes_function_offsets?: unknown }
    if (typeof mappings !== 'string' || mappings === '' || !Array.isArray(sources) || sources.length === 0) return undefined
    if (JSON.stringify(offsets) !== JSON.stringify(functionOffsets)) return undefined
    return map as Record<string, unknown>
  } catch {
    return undefined
  }
}

// --- Reading a map: enough to symbolicate one frame (docs/publish.md). ---

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Decodes source map `mappings` into [generatedColumn, source, line, column] segments per generated line (0-based). */
export function decodeMappings(mappings: string): number[][][] {
  const lines: number[][][] = []
  const state = [0, 0, 0, 0]
  for (const line of mappings.split(';')) {
    state[0] = 0
    const segments: number[][] = []
    for (const text of line.split(',')) {
      if (text === '') continue
      const values: number[] = []
      let value = 0
      let shift = 0
      for (const character of text) {
        const digit = BASE64.indexOf(character)
        if (digit < 0) throw new Error(`Invalid base64 VLQ character "${character}"`)
        value += (digit & 31) << shift
        if (digit & 32) shift += 5
        else {
          values.push(value & 1 ? -(value >>> 1) : value >>> 1)
          value = 0
          shift = 0
        }
      }
      for (let index = 0; index < values.length && index < 4; index++) state[index]! += values[index]!
      segments.push(values.length >= 4 ? [state[0]!, state[1]!, state[2]!, state[3]!] : [state[0]!])
    }
    lines.push(segments)
  }
  return lines
}

/**
 * The original position of a generated position (`line` 1-based, `column` 0-based, as a Hermes frame
 * `main.hbc:1:<offset>` gives them): the last segment at or before the column. Lines are 1-based in the result.
 */
export function originalPosition(map: { sources: string[]; mappings: string }, line: number, column: number) {
  const segments = decodeMappings(map.mappings)[line - 1] ?? []
  let found: number[] | undefined
  for (const segment of segments) {
    if (segment[0]! > column) break
    if (segment.length >= 4) found = segment
  }
  if (found === undefined) return undefined
  return { source: map.sources[found[1]!]!, line: found[2]! + 1, column: found[3]! }
}

/** The source file of a bundle line: the nearest `//#region <file>` above it, and the line's offset inside that region. */
export function originalFile(bundle: string, line: number): { file: string; regionLine: number; offset: number } | undefined {
  const lines = bundle.split('\n')
  for (let index = Math.min(line, lines.length) - 1; index >= 0; index--) {
    const text = lines[index]!.trim()
    if (text.startsWith('//#endregion') && index !== line - 1) return undefined
    const match = /^\/\/#region (.+)$/.exec(text)
    if (match !== null) return { file: match[1]!, regionLine: index + 1, offset: line - index - 1 }
  }
  return undefined
}
