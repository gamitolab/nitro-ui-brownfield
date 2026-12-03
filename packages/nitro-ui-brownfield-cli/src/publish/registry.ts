import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PreviousManifestSource } from '../check/manifest'
import { parseVersion } from '../check/version'
import { readManifestFile } from '../manifest'

/**
 * The local registry `nuib publish` writes: the XCFramework and the AAR, the manifest, the debug symbols and the
 * source maps. A directory, never a remote: no network and no credentials. Layout
 * (docs/publish.md):
 *
 *   <registry>/
 *     registry.json                                   index (schema nuib.registry/1): artifacts → published versions
 *     maven/<group path>/<artifact>/<version>/        the AAR and its POM, a Maven repository layout
 *     maven/<group path>/<artifact>/maven-metadata.xml
 *     <name>/<version>/
 *       manifest.json                                 the packaged manifest: the CI's memory for the next version
 *       size-report.json, size-report.txt             weight per layer and slice/ABI, difference from the previous
 *       swiftpm/Package.swift                         binaryTarget(path: "<name>.xcframework.zip")
 *       swiftpm/<name>.xcframework.zip, swiftpm/checksum.txt   the SwiftPM checksum, for a later URL target
 *       symbols/ios/<slice>/<name>.framework.dSYM     symbols/android/<abi>/*.so     symbols/<platform>/main.hbc.map
 *
 * "The last published manifest" is the manifest of the highest published version of the artifact that is not newer
 * than the version in question: for `nuib check` the configured version itself counts once it is published (the
 * check then shows what changed since that publication), for `nuib publish` it does not (a republish with --force is
 * compared with the version before it). Versions newer than the one in question belong to a later line and are
 * ignored, so a maintenance release of 1.x is compared with 1.x.
 */
export const REGISTRY_SCHEMA = 'nuib.registry/1'
export const INDEX_FILE = 'registry.json'

export interface PublishedVersion {
  version: string
  platforms: string[]
  contract: string
  /** ISO time of the publication. */
  published: string
}

export interface RegistryIndex {
  schema: string
  artifacts: Record<string, { versions: PublishedVersion[] }>
}

export class RegistryError extends Error {
  override name = 'RegistryError'
}

/** Semantic version order; a prerelease sorts before its release (1.0.0-beta.1 < 1.0.0). */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  for (const position of ['major', 'minor', 'patch'] as const) {
    if (left[position] !== right[position]) return left[position] - right[position]
  }
  if (left.prerelease === right.prerelease) return 0
  if (left.prerelease === undefined) return 1
  if (right.prerelease === undefined) return -1
  return comparePrerelease(left.prerelease, right.prerelease)
}

/**
 * SemVer 11.4: identifiers compared one by one; numeric ones numerically and below alphanumeric ones, which
 * compare in ASCII order; a shorter list that is a prefix of the other sorts first (beta.2 < beta.10 < beta.10.1).
 */
function comparePrerelease(a: string, b: string): number {
  const left = a.split('.')
  const right = b.split('.')
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const x = left[index]!
    const y = right[index]!
    if (x === y) continue
    const xNumeric = /^\d+$/.test(x)
    const yNumeric = /^\d+$/.test(y)
    if (xNumeric && yNumeric) return Number(x) - Number(y)
    if (xNumeric) return -1
    if (yNumeric) return 1
    return x < y ? -1 : 1
  }
  return left.length - right.length
}

export async function readIndex(registry: string): Promise<RegistryIndex> {
  const file = join(registry, INDEX_FILE)
  if (!existsSync(file)) return { schema: REGISTRY_SCHEMA, artifacts: {} }
  let json: unknown
  try {
    json = JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    throw new RegistryError(`${file} is not valid JSON: ${(error as Error).message}`)
  }
  const index = (typeof json === 'object' && json !== null ? json : {}) as Partial<RegistryIndex>
  if (index.schema !== REGISTRY_SCHEMA) {
    const found = typeof index.schema === 'string' ? index.schema : index.schema === undefined ? 'no schema' : JSON.stringify(index.schema)
    throw new RegistryError(
      `${file}: unsupported registry schema ${found}; this nuib reads ${REGISTRY_SCHEMA} only. ` +
        `The artifacts in it must be published again with this version of nuib: move ${registry} aside, then run nuib package and nuib publish for each version.`,
    )
  }
  if (typeof index.artifacts !== 'object' || index.artifacts === null || Array.isArray(index.artifacts)) throw new RegistryError(`${file} is not a ${REGISTRY_SCHEMA} index: artifacts is missing`)
  return index as RegistryIndex
}

export async function writeIndex(registry: string, index: RegistryIndex): Promise<void> {
  for (const artifact of Object.values(index.artifacts)) artifact.versions.sort((a, b) => compareVersions(a.version, b.version))
  await writeFile(join(registry, INDEX_FILE), `${JSON.stringify(index, null, 2)}\n`)
}

/** A registry directory ignores itself, like `.nuib`: published files never reach git. */
export async function createRegistry(registry: string): Promise<void> {
  await mkdir(registry, { recursive: true })
  const ignore = join(registry, '.gitignore')
  if (!existsSync(ignore)) await writeFile(ignore, '# Written by nuib publish: a local registry, never committed.\n*\n')
}

export function versionDirectory(registry: string, name: string, version: string): string {
  return join(registry, name, version)
}

/** The published versions of an artifact, ascending. */
export async function publishedVersions(registry: string, name: string): Promise<PublishedVersion[]> {
  const versions = (await readIndex(registry)).artifacts[name]?.versions ?? []
  return [...versions].sort((a, b) => compareVersions(a.version, b.version))
}

/** The highest version not newer than `version` (equal included only with `includeSame`), or undefined. */
export function previousVersion(versions: string[], version: string, includeSame: boolean): string | undefined {
  const candidates = versions.filter((candidate) => {
    const order = compareVersions(candidate, version)
    return order < 0 || (includeSame && order === 0)
  })
  return candidates.sort(compareVersions).pop()
}

/** `nuib check`'s default previous manifest: the last published one in the registry (see the note above). */
export function registrySource(registry: string): PreviousManifestSource {
  return {
    describe: `registry ${registry}`,
    async find(_project, config) {
      const versions = (await publishedVersions(registry, config.name)).map((entry) => entry.version)
      const previous = previousVersion(versions, config.version, true)
      if (previous === undefined) return undefined
      const file = join(versionDirectory(registry, config.name, previous), 'manifest.json')
      return { manifest: await readManifestFile(file), location: `registry ${registry}: ${config.name} ${previous}` }
    },
  }
}

/** maven-metadata.xml of an artifact: the versions the registry holds, the highest as latest and release. */
export function mavenMetadata(group: string, artifact: string, versions: string[], updated: Date): string {
  const sorted = [...versions].sort(compareVersions)
  const latest = sorted[sorted.length - 1] ?? ''
  const releases = sorted.filter((version) => parseVersion(version).prerelease === undefined)
  const stamp = updated.toISOString().replace(/[-:T]/g, '').slice(0, 14)
  return `<?xml version="1.0" encoding="UTF-8"?>
<metadata>
  <groupId>${group}</groupId>
  <artifactId>${artifact}</artifactId>
  <versioning>
    <latest>${latest}</latest>
    <release>${releases[releases.length - 1] ?? ''}</release>
    <versions>
${sorted.map((version) => `      <version>${version}</version>`).join('\n')}
    </versions>
    <lastUpdated>${stamp}</lastUpdated>
  </versioning>
</metadata>
`
}
