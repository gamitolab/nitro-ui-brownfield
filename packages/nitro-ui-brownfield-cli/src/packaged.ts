import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, mkdir, readdir, readFile, readlink, rename, rm } from 'node:fs/promises'
import { join, relative } from 'node:path'
import type { Manifest } from './manifest'
import { PlistError, readPlistString } from './plist'
import { VARIANT_INFO_KEY } from './variant'
import { readZipEntry, ZipError } from './zip'

/*
 * What `nuib package` leaves in `<out>` and what `nuib publish` may take from it.
 *
 * - Staging: each platform step writes into `<out>/.nuib-staging/<platform>/`, laid out like `<out>`. Only after the
 *   step returned (its build, its AAR checks and its leak barrier passed) are its directories moved into place. The
 *   manifest is removed before the first step and written after the last one, so a failed run leaves no manifest:
 *   `nuib publish` then refuses the output instead of publishing new binaries under an old manifest.
 * - Hashes: the manifest records the SHA-256 of every file of the packaged artifacts (the XCFramework, the Maven
 *   version directory), by path relative to `<out>`. `nuib publish` hashes the files again and refuses any difference.
 * - Variant: `nuib publish` also reads the variant each binary records (`NitroUIBrownfieldVariant` in every slice's Info.plist, the
 *   AAR's `assets/nitro-ui-brownfield/variant`) and refuses anything but `release`.
 */

/** The staging directory of one `nuib package` run, inside `<out>` so the moves stay on one volume. */
export const STAGING_DIRECTORY = '.nuib-staging'

/** The AAR asset that records the variant (written by the library's packaging build). */
export const AAR_VARIANT_ASSET = 'assets/nitro-ui-brownfield/variant'

/**
 * Moves what one platform step wrote under `staging` into `out`: each second-level directory (`ios/<name>`,
 * `android/maven`, `symbols/ios`, `symbols/android`) replaces the one in `out`; anything else in `out` stays.
 */
export async function promoteStaged(staging: string, out: string): Promise<string[]> {
  const moved: string[] = []
  if (!existsSync(staging)) return moved
  for (const top of (await readdir(staging, { withFileTypes: true })).filter((entry) => entry.isDirectory())) {
    await mkdir(join(out, top.name), { recursive: true })
    for (const entry of await readdir(join(staging, top.name))) {
      const target = join(out, top.name, entry)
      await rm(target, { recursive: true, force: true })
      await rename(join(staging, top.name, entry), target)
      moved.push(join(top.name, entry))
    }
  }
  await rm(staging, { recursive: true, force: true })
  return moved.sort()
}

/** Where a platform's packaged artifact lives under `<out>`, from the manifest's platform entries. */
export function artifactDirectories(name: string, version: string, platforms: Manifest['platforms']): { ios?: string; android?: string } {
  const directories: { ios?: string; android?: string } = {}
  const ios = platforms.ios
  if (ios !== undefined) directories.ios = join(ios.swiftPackage, `${ios.module}.xcframework`)
  const android = platforms.android
  if (android !== undefined) {
    const [group, artifact] = android.coordinate.split(':') as [string, string]
    directories.android = join(android.repository, group.replaceAll('.', '/'), artifact, version)
  }
  return directories
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

/** SHA-256 of every file under `directory` (a symbolic link hashes its target path), by path relative to `out`. */
async function hashTree(out: string, directory: string, into: Record<string, string>): Promise<void> {
  const root = join(out, directory)
  if (!existsSync(root)) return
  for (const entry of await readdir(root, { recursive: true })) {
    const path = join(root, entry)
    const info = await lstat(path)
    if (info.isSymbolicLink()) into[relative(out, path)] = sha256(Buffer.from(`symlink:${await readlink(path)}`))
    else if (info.isFile()) into[relative(out, path)] = sha256(await readFile(path))
  }
}

/** The `files` record of the manifest: every file of the packaged artifacts and its SHA-256, sorted by path. */
export async function hashArtifacts(out: string, name: string, version: string, platforms: Manifest['platforms']): Promise<Record<string, string>> {
  const files: Record<string, string> = {}
  const directories = artifactDirectories(name, version, platforms)
  for (const directory of [directories.ios, directories.android]) if (directory !== undefined) await hashTree(out, directory, files)
  return Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

/**
 * The variant one XCFramework slice records: `undefined` when its Info.plist has no such key or is missing, an
 * Error when the Info.plist cannot be read. Read in JavaScript (XML and binary property lists), with no macOS tool.
 */
async function sliceVariant(plist: string): Promise<string | undefined | Error> {
  if (!existsSync(plist)) return undefined
  try {
    return await readPlistString(plist, VARIANT_INFO_KEY)
  } catch (error) {
    if (error instanceof PlistError) return error
    throw error
  }
}

/** The variant the AAR records, `undefined` when it has none, an Error when the AAR is not a readable zip archive. */
async function aarVariant(aar: string): Promise<string | undefined | Error> {
  try {
    return readZipEntry(await readFile(aar), AAR_VARIANT_ASSET)?.toString('utf8').trim() || undefined
  } catch (error) {
    if (error instanceof ZipError || (error as { code?: string }).code?.startsWith('Z_') === true) return new Error((error as Error).message)
    throw error
  }
}

/**
 * Why the packaged files under `out` are not the ones `manifest` describes, or not a release build; empty when they
 * are. Every problem is listed, not only the first. Runs no external tool, so it works wherever nuib runs.
 */
export async function verifyPackaged(out: string, manifest: Manifest): Promise<string[]> {
  const problems: string[] = []
  const { name, version } = manifest.artifact
  const directories = artifactDirectories(name, version, manifest.platforms)

  if (directories.ios !== undefined) {
    const xcframework = join(out, directories.ios)
    const module = manifest.platforms.ios!.module
    if (!existsSync(xcframework)) problems.push(`no XCFramework at ${directories.ios}`)
    else {
      const slices = (await readdir(xcframework, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory() && existsSync(join(xcframework, entry.name, `${module}.framework`)))
        .map((entry) => entry.name)
        .sort()
      const recorded = Object.keys(manifest.platforms.ios!.slices ?? {}).sort()
      if (recorded.length > 0 && slices.join(',') !== recorded.join(',')) problems.push(`the XCFramework has the slices ${slices.join(', ') || 'none'}, the manifest records ${recorded.join(', ')}`)
      for (const slice of slices) {
        const variant = await sliceVariant(join(xcframework, slice, `${module}.framework`, 'Info.plist'))
        if (variant instanceof Error) problems.push(`the ${slice} binary's Info.plist cannot be read (${variant.message}); only a release build that records ${VARIANT_INFO_KEY} is published`)
        else if (variant !== 'release') problems.push(`the ${slice} binary is ${variant === undefined ? `not marked (no ${VARIANT_INFO_KEY} in its Info.plist)` : `the ${variant} variant (${VARIANT_INFO_KEY})`}; only release is published`)
      }
    }
  }

  if (directories.android !== undefined) {
    const [, artifact] = manifest.platforms.android!.coordinate.split(':') as [string, string]
    const aar = join(out, directories.android, `${artifact}-${version}.aar`)
    if (!existsSync(aar)) problems.push(`no AAR at ${relative(out, aar)}`)
    else {
      const variant = await aarVariant(aar)
      if (variant instanceof Error) problems.push(`the AAR cannot be read as a zip archive (${variant.message}); only a release build is published`)
      else if (variant !== 'release') problems.push(`the AAR is ${variant === undefined ? `not marked (no ${AAR_VARIANT_ASSET})` : `the ${variant} variant (${AAR_VARIANT_ASSET})`}; only release is published`)
    }
  }

  if (manifest.files === undefined) {
    problems.push(`the manifest (${manifest.schema}) records no file hashes, so its binaries cannot be checked: package again with nuib package`)
  } else {
    const actual = await hashArtifacts(out, name, version, manifest.platforms)
    for (const [path, digest] of Object.entries(manifest.files)) {
      if (actual[path] === undefined) problems.push(`${path} is missing`)
      else if (actual[path] !== digest) problems.push(`${path} changed after packaging (SHA-256 ${actual[path]!.slice(0, 12)}…, the manifest records ${digest.slice(0, 12)}…)`)
    }
    for (const path of Object.keys(actual)) if (manifest.files[path] === undefined) problems.push(`${path} was added after packaging`)
  }
  return problems
}
