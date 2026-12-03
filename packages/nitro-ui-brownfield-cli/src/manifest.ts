import { readFile } from 'node:fs/promises'
import type { BrownfieldConfig } from './config'
import { type Contract, contractHash } from './contract'
import type { Variant } from './variant'

/**
 * Versioned schema id of manifest.json; documented in the package README. Format 6 is the first and only format
 * this nuib reads: the shape of format 5 with two fields renamed (`nitroUIVersion`, `toolchain.nuib`).
 * `contract` is the typed contract with each surface's props schema; `hashes.<platform>.facade` is the key of the
 * generated facade; the platforms name the public module (iOS) and package (Android); `artifact.variant` is `release` or
 * `dev`; the packaged binaries are stripped, and each platform has `symbols`, the identifiers that tie the debug files
 * written beside the artifact to its binaries, and the code size of the framework and facade layers; `files` is the
 * SHA-256 of every file of the packaged artifacts by path relative to the output directory, which `nuib publish`
 * compares with the files before publishing them.
 */
export const MANIFEST_SCHEMA = 'nuib.manifest/6'

/** The schemas the read side accepts: only the one this nuib writes (no backward compatibility). */
export const READABLE_SCHEMAS = [MANIFEST_SCHEMA]

/**
 * Sizes of one iOS slice, in bytes. `binary` is the framework binary as shipped (stripped).
 * `frameworkObject` is the compiled framework's object file (debug info included, pre-link); `frameworkCode` and
 * `facadeCode` are the code and data of the framework object and of the facade's objects (no debug info, pre-link).
 */
export type IOSSliceSizes = {
  binary: number
  binaryUnstripped?: number
  frameworkObject: number
  frameworkCode: number
  facadeCode: number
  bytecode: number
  interface: number
}

/** Sizes of one Android ABI, in bytes, as in the AAR (stripped by AGP); `frameworkCode` as on iOS. */
export type AndroidAbiSizes = {
  runtimeLibrary: number
  runtimeLibraryUnstripped?: number
  frameworkObject: number
  frameworkCode: number
  bytecode: number
  libraries: number
}

/** The source map of the bytecode, or why there is none. Paths are relative to the output (or version) directory. */
export type SourceMapRecord = { status: 'written'; path: string; bundle: string; bytecodeSha256: string } | { status: 'unavailable'; reason: string }

export interface IOSSymbols {
  /** Per slice: the Mach-O UUID shared by the shipped binary and its dSYM, and the dSYM's path. */
  slices: Record<string, { uuid: string; dsym: string }>
  sourceMap: SourceMapRecord
}

export interface AndroidSymbols {
  /** Per ABI and library: the GNU build id shared by the shipped and the unstripped library, and the latter's path. */
  abis: Record<string, Record<string, { buildId: string; path: string; debugInfo: boolean }>>
  sourceMap: SourceMapRecord
}

export interface IOSOutput {
  engine: string
  framework: string
  /** SHA-256 of the generated Swift facade source (the facade layer's key). */
  facade: string
  /** The public Swift module the app imports: `brownfield.name`. */
  module: string
  swiftPackage: string
  slices: Record<string, IOSSliceSizes>
  symbols?: IOSSymbols
}

export interface AndroidOutput {
  engine: string
  framework: string
  /** SHA-256 of the generated Kotlin facade source (the facade layer's key). */
  facade: string
  /** The Kotlin package of the generated facade. */
  package: string
  repository: string
  aar: number
  /** Bytes of the generated facade's classes in the AAR's classes.jar (uncompressed). */
  facadeClasses: number
  abis: Record<string, AndroidAbiSizes>
  symbols?: AndroidSymbols
}

export interface ManifestInput {
  config: BrownfieldConfig
  variant: Variant
  nitroUIVersion: string
  contract: Contract
  nativeModules: { name: string; package: string; version: string }[]
  toolchain: Record<string, string>
  ios?: IOSOutput
  android?: AndroidOutput
}

/** The read side of manifest.json, format 6. */
export interface Manifest {
  schema: string
  artifact: { name: string; version: string; variant: string }
  nitroUIVersion: string
  hashes: {
    contract: string
    ios?: { engine: string; framework: string; facade: string }
    android?: { engine: string; framework: string; facade: string }
  }
  contract: Contract
  nativeModules: { name: string; package: string; version: string }[]
  platforms: {
    ios?: { minimum: string; module: string; swiftPackage: string; slices: Record<string, IOSSliceSizes>; symbols?: IOSSymbols }
    android?: {
      minSdk: number
      coordinate: string
      package: string
      repository: string
      aar: number
      facadeClasses: number
      abis: Record<string, AndroidAbiSizes>
      symbols?: AndroidSymbols
    }
  }
  toolchain: Record<string, string>
  /** SHA-256 of every file of the packaged artifacts, by path relative to the output directory. */
  files?: Record<string, string>
}

export class ManifestError extends Error {
  override name = 'ManifestError'
}

/** A manifest written in another format (an older nuib, or another tool): it has to be packaged again. */
export class ManifestSchemaError extends ManifestError {
  override name = 'ManifestSchemaError'
}

/** The one message for a manifest in another format; `location` names the file. */
export function unsupportedSchemaMessage(location: string, schema: unknown): string {
  const found = typeof schema === 'string' ? schema : schema === undefined ? 'no schema' : JSON.stringify(schema)
  return `${location}: unsupported manifest schema ${found}; this nuib reads ${MANIFEST_SCHEMA} only. Package again with this version of nuib: nuib package`
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const IOS_SLICE_FIELDS = ['binary', 'frameworkObject', 'frameworkCode', 'facadeCode', 'bytecode', 'interface'] as const
const ANDROID_ABI_FIELDS = ['runtimeLibrary', 'frameworkObject', 'frameworkCode', 'bytecode', 'libraries'] as const

/**
 * Checks every field format 6 always writes (`buildManifest`), so a reader never meets a missing one; `location` names
 * the file in the messages, and each refusal names the missing field by its path. Optional: `files` (added after
 * packaging), the platforms' `symbols` and the unstripped sizes.
 */
export function parseManifest(json: unknown, location: string): Manifest {
  const refuse = (message: string): never => {
    throw new ManifestError(`${location}: ${message}`)
  }
  if (!isObject(json)) return refuse('not a JSON object')
  if (typeof json.schema !== 'string' || !READABLE_SCHEMAS.includes(json.schema)) throw new ManifestSchemaError(unsupportedSchemaMessage(location, json.schema))
  const field = (parent: Record<string, unknown>, path: string, key: string, type: 'string' | 'number' | 'object' | 'array'): any => {
    const value = parent[key]
    const ok = type === 'object' ? isObject(value) : type === 'array' ? Array.isArray(value) : typeof value === type
    if (!ok) refuse(`${path === '' ? key : `${path}.${key}`} is missing`)
    return value
  }
  const artifact = field(json, '', 'artifact', 'object')
  for (const key of ['name', 'version', 'variant']) field(artifact, 'artifact', key, 'string')
  field(json, '', 'nitroUIVersion', 'string')
  const hashes = field(json, '', 'hashes', 'object')
  field(hashes, 'hashes', 'contract', 'string')
  field(field(json, '', 'contract', 'object'), 'contract', 'surfaces', 'array')
  field(json, '', 'nativeModules', 'array')
  field(json, '', 'toolchain', 'object')
  const platforms = field(json, '', 'platforms', 'object')
  if (platforms.ios === undefined && platforms.android === undefined) refuse('platforms names no platform (ios or android)')
  for (const platform of ['ios', 'android'] as const) {
    if (platforms[platform] === undefined) continue
    const platformHashes = field(hashes, 'hashes', platform, 'object')
    for (const key of ['engine', 'framework', 'facade']) field(platformHashes, `hashes.${platform}`, key, 'string')
  }
  if (platforms.ios !== undefined) {
    const ios = field(platforms, 'platforms', 'ios', 'object')
    for (const key of ['minimum', 'module', 'swiftPackage']) field(ios, 'platforms.ios', key, 'string')
    const slices = field(ios, 'platforms.ios', 'slices', 'object')
    for (const [name, slice] of Object.entries(slices)) {
      if (!isObject(slice)) refuse(`platforms.ios.slices.${name} is missing`)
      for (const key of IOS_SLICE_FIELDS) field(slice as Record<string, unknown>, `platforms.ios.slices.${name}`, key, 'number')
    }
  }
  if (platforms.android !== undefined) {
    const android = field(platforms, 'platforms', 'android', 'object')
    field(android, 'platforms.android', 'minSdk', 'number')
    for (const key of ['coordinate', 'package', 'repository']) field(android, 'platforms.android', key, 'string')
    for (const key of ['aar', 'facadeClasses']) field(android, 'platforms.android', key, 'number')
    const abis = field(android, 'platforms.android', 'abis', 'object')
    for (const [name, abi] of Object.entries(abis)) {
      if (!isObject(abi)) refuse(`platforms.android.abis.${name} is missing`)
      for (const key of ANDROID_ABI_FIELDS) field(abi as Record<string, unknown>, `platforms.android.abis.${name}`, key, 'number')
    }
  }
  return json as unknown as Manifest
}

export async function readManifestFile(path: string): Promise<Manifest> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch {
    throw new ManifestError(`${path} cannot be read`)
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (error) {
    throw new ManifestError(`${path} is not valid JSON: ${(error as Error).message}`)
  }
  return parseManifest(json, path)
}

/** The manifest is CI memory: nothing reads it at run time. */
export function buildManifest(input: ManifestInput): Manifest {
  const { config, ios, android } = input
  if (ios === undefined && android === undefined) throw new Error('A manifest needs at least one packaged platform.')
  const hashes: Manifest['hashes'] = { contract: contractHash(input.contract) }
  const platforms: Manifest['platforms'] = {}
  if (ios !== undefined) {
    hashes.ios = { engine: ios.engine, framework: ios.framework, facade: ios.facade }
    platforms.ios = { minimum: config.ios!.minimum, module: ios.module, swiftPackage: ios.swiftPackage, slices: ios.slices, ...(ios.symbols === undefined ? {} : { symbols: ios.symbols }) }
  }
  if (android !== undefined) {
    const { group, artifact, minSdk } = config.android!
    hashes.android = { engine: android.engine, framework: android.framework, facade: android.facade }
    platforms.android = {
      minSdk,
      coordinate: `${group}:${artifact}:${config.version}`,
      package: android.package,
      repository: android.repository,
      aar: android.aar,
      facadeClasses: android.facadeClasses,
      abis: android.abis,
      ...(android.symbols === undefined ? {} : { symbols: android.symbols }),
    }
  }
  return {
    schema: MANIFEST_SCHEMA,
    artifact: { name: config.name, version: config.version, variant: input.variant },
    nitroUIVersion: input.nitroUIVersion,
    hashes,
    contract: input.contract,
    nativeModules: input.nativeModules,
    platforms,
    toolchain: input.toolchain,
  }
}
