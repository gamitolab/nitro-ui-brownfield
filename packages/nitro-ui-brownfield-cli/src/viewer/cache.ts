import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import type { Platform } from '../config'
import { sha256 } from '../hash'

/** The viewer app templates, one directory per platform, inside this package. */
export const VIEWER_TEMPLATES: Record<Platform, string> = {
  ios: join(import.meta.dirname, '../../viewer/ios'),
  android: join(import.meta.dirname, '../../viewer/android'),
}

/**
 * What a built viewer app depends on, and so its cache key (built locally, once per key):
 *
 * - the engine hash of the project's dev variant (the viewer is built with the project's own engine);
 * - the template: a hash of the template files, so any change to the viewer's own code rebuilds it;
 * - the artifact name (the module the viewer links), the viewer's bundle id and the minimum OS.
 *
 * Not in the key, because the viewer receives them as data at every `nuib dev`: the contract (surfaces and props
 * schemas), the presets, and the app's own code. The artifact's framework is also copied into the cached app at every
 * run, so a new surface or a changed facade reaches the viewer without rebuilding its native code.
 */
export interface ViewerInputs {
  platform: Platform
  engine: string
  template: string
  name: string
  bundleId: string
  minimum: string
}

/** The part of a manifest the key reads. */
export interface ViewerManifest {
  artifact: { name: string; version: string }
  hashes: Partial<Record<Platform, { engine: string }>>
  contract: import('../contract').Contract
  platforms: { ios?: { minimum: string }; android?: { minSdk: number } }
}

export function viewerInputs(platform: Platform, manifest: ViewerManifest, template: string): ViewerInputs {
  const engine = manifest.hashes[platform]?.engine
  if (engine === undefined) throw new Error(`The manifest has no ${platform} engine hash: package the dev variant for ${platform} first`)
  const minimum = platform === 'ios' ? manifest.platforms.ios?.minimum : String(manifest.platforms.android?.minSdk ?? '')
  return { platform, engine, template, name: manifest.artifact.name, bundleId: viewerBundleId(manifest.artifact.name), minimum: minimum ?? '' }
}

export function viewerKey(inputs: ViewerInputs): string {
  const { platform, engine, template, name, bundleId, minimum } = inputs
  return sha256(JSON.stringify({ schema: 'nuib.viewer-key/1', platform, engine, template, name, bundleId, minimum }))
}

/** Why a viewer must be built, compared with the inputs of the last one built for this project. Empty: reuse. */
export function rebuildReasons(previous: ViewerInputs | undefined, current: ViewerInputs): string[] {
  if (previous === undefined) return ['no viewer was built for this project yet']
  const short = (value: string) => value.slice(0, 12)
  const reasons: string[] = []
  if (previous.engine !== current.engine) reasons.push(`the engine changed (${short(previous.engine)} → ${short(current.engine)})`)
  if (previous.template !== current.template) reasons.push(`the viewer template changed (${short(previous.template)} → ${short(current.template)})`)
  if (previous.name !== current.name) reasons.push(`the artifact name changed (${previous.name} → ${current.name})`)
  if (previous.bundleId !== current.bundleId) reasons.push(`the viewer bundle id changed (${previous.bundleId} → ${current.bundleId})`)
  if (previous.minimum !== current.minimum) reasons.push(`the minimum OS changed (${previous.minimum} → ${current.minimum})`)
  if (reasons.length === 0 && previous.platform !== current.platform) reasons.push(`the platform changed`)
  return reasons
}

/** The prefix of every viewer's bundle and application id; the pairing leaves those apps out unless asked for one. */
export const VIEWER_ID_PREFIX = 'dev.nitroui.brownfield.delivery.viewer.'

/** One viewer per artifact on a device: `dev.nitroui.brownfield.delivery.viewer.<artifact name in lower case>`. */
export function viewerBundleId(name: string): string {
  const suffix = name.toLowerCase().replace(/[^a-z0-9-]/g, '-')
  return `${VIEWER_ID_PREFIX}${suffix}`
}

const IGNORED = new Set(['.DS_Store', 'xcuserdata', 'build', '.build', 'DerivedData'])

/** SHA-256 over the template's files (relative path and bytes), sorted; Xcode user state is ignored. */
export async function templateHash(directory: string): Promise<string> {
  const entries: string[] = []
  const visit = async (current: string) => {
    for (const entry of (await readdir(current, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (IGNORED.has(entry.name)) continue
      const path = join(current, entry.name)
      if (entry.isDirectory()) await visit(path)
      else if (entry.isFile()) entries.push(`${relative(directory, path)}\0${sha256(await readFile(path))}`)
    }
  }
  await visit(directory)
  return sha256(entries.join('\n'))
}
