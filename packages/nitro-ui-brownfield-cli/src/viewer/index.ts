import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { ignoreItself, readJson, writeJson } from '../cache'
import type { Platform } from '../config'
import { contractHash } from '../contract'
import { type ViewerInputs, type ViewerManifest, rebuildReasons, templateHash, viewerInputs, viewerKey } from './cache'
import { type Field, formFields, initialProps } from './form'
import { androidViewer } from './android'
import { iosViewer } from './ios'
import { formatProblem, type Preset, type PresetProblem, readPresets } from './presets'

/**
 * The viewer app: a minimal native app, built from a template in this package with the project's own
 * artifact (dev variant), that lists the project's surfaces and opens each one with props edited in a form generated
 * from the contract, in three test frames, with the presets of the repository and the boot and mount timings.
 *
 * This module is platform-neutral: the form model, the presets, the cache key and the order of the steps. Each
 * platform implements `ViewerPlatform` in its own file (ios.ts, android.ts) and adds its
 * template under `viewer/<platform>/`.
 */
export interface ViewerPlatform {
  readonly platform: Platform
  /** The template directory; its file hash is part of the cache key. */
  readonly template: string
  /** The built app's file or directory name inside a cache entry (`Viewer.app` on iOS, `Viewer.apk` on Android). */
  readonly appFile: string
  /**
   * The device to open the viewer on: the one `requested` names, or the only one running. Called first, so an
   * ambiguous or missing device fails before any packaging or build. Returns its id (simulator UDID, emulator serial).
   */
  pickDevice(request: { requested?: string }): Promise<string>
  /**
   * Packages the project's dev variant for the viewer (cached layers make this seconds after the first time) and
   * returns its manifest and the local artifact the viewer links (iOS: the SwiftPM wrapper package directory; Android:
   * the local Maven repository).
   */
  packageArtifact(request: { project: string; log: Log }): Promise<{ manifest: ViewerManifest; artifact: string }>
  /** Renders the template for this artifact and builds the app into `request.app`. Called only on a cache miss. */
  build(request: BuildRequest): Promise<void>
  /**
   * Makes the app to install from the cached build: a copy with the current artifact binary and `data` inside, so
   * contract, presets and app-code changes need no build. Returns the path to install.
   */
  stage(request: StageRequest): Promise<string>
  /** Installs the staged app, pairs it with the dev server and opens it. Returns the device used. */
  open(request: OpenRequest): Promise<{ device: string }>
}

export type Log = (line: string) => void

export interface BuildRequest {
  project: string
  /** The cache entry directory (exists); the platform may keep its project and build products here. */
  entry: string
  /** Where the built app must end up. */
  app: string
  artifact: string
  manifest: ViewerManifest
  inputs: ViewerInputs
  /** The data at build time; the template bundles it as the default (a staged app always gets the current one). */
  data: ViewerData
  reasons: string[]
  log: Log
}

export interface StageRequest {
  entry: string
  app: string
  artifact: string
  manifest: ViewerManifest
  data: ViewerData
  log: Log
}

export interface OpenRequest {
  /** The staged app. */
  app: string
  bundleId: string
  name: string
  url: string
  /** The device id `pickDevice` returned. */
  device: string
  log: Log
}

/** Schema id of the data document the viewer reads at launch (`viewer.json` inside the app). */
export const VIEWER_DATA_SCHEMA = 'nuib.viewer/1'

export interface ViewerSurface {
  name: string
  fields: Field[]
  /** The props the surface opens with when no preset is chosen; valid against its schema. */
  initialProps: Record<string, unknown>
  presets: Preset[]
}

export interface ViewerData {
  schema: typeof VIEWER_DATA_SCHEMA
  artifact: { name: string; version: string }
  contractHash: string
  surfaces: ViewerSurface[]
  /** Presets left out, so the viewer can show them too. */
  problems: PresetProblem[]
}

export function buildViewerData(manifest: ViewerManifest, presets: Record<string, Preset[]>, problems: PresetProblem[]): ViewerData {
  return {
    schema: VIEWER_DATA_SCHEMA,
    artifact: { name: manifest.artifact.name, version: manifest.artifact.version },
    contractHash: contractHash(manifest.contract),
    surfaces: manifest.contract.surfaces.map((surface) => ({
      name: surface.name,
      fields: formFields(surface.props),
      initialProps: initialProps(surface.props),
      presets: presets[surface.name] ?? [],
    })),
    problems,
  }
}

/** The viewer of a platform (undefined is kept for a platform without one). */
export function viewerPlatform(platform: Platform): ViewerPlatform | undefined {
  return platform === 'ios' ? iosViewer() : androidViewer()
}

export interface OpenViewerOptions {
  project: string
  /** The dev server's URL as the device reaches it. */
  url: string
  device?: string
  log: Log
}

export interface OpenViewerResult {
  built: boolean
  cacheEntry: string
  problems: PresetProblem[]
  device?: string
  seconds: number
}

/**
 * What `nuib dev` does for the viewer after the dev server answers: package the dev variant, read the presets, get the
 * viewer for this engine and template (build it once, else reuse it), put the current artifact and data into it,
 * install it, pair it with the dev server and open it.
 */
export async function openViewer(platform: ViewerPlatform, options: OpenViewerOptions): Promise<OpenViewerResult> {
  const started = performance.now()
  const { project, log } = options
  const device = await platform.pickDevice({ requested: options.device })
  const { manifest, artifact } = await platform.packageArtifact({ project, log })
  const { presets, problems } = await readPresets(project, manifest.contract)
  for (const problem of problems) log(`nuib dev: invalid preset: ${formatProblem(problem)}`)
  const presetCount = Object.values(presets).reduce((sum, list) => sum + list.length, 0)
  const data = buildViewerData(manifest, presets, problems)

  const inputs = viewerInputs(platform.platform, manifest, await templateHash(platform.template))
  const key = viewerKey(inputs)
  const root = join(project, '.nuib', 'cache', 'viewer', platform.platform)
  await ignoreItself(join(project, '.nuib'))
  const entry = join(root, key)
  const app = join(entry, platform.appFile)
  const last = await readJson<{ key: string; inputs: ViewerInputs }>(join(root, 'last.json'))

  let built = false
  if (existsSync(app)) {
    log(`nuib dev: reusing the viewer built for engine ${inputs.engine.slice(0, 12)} (${entry})`)
  } else {
    const reasons = rebuildReasons(last?.inputs, inputs)
    if (reasons.length === 0) reasons.push('the cached viewer is missing')
    log(`nuib dev: building the viewer: ${reasons.join('; ')}`)
    const buildStarted = performance.now()
    await rm(entry, { recursive: true, force: true })
    await platform.build({ project, entry, app, artifact, manifest, inputs, data, reasons, log })
    if (!existsSync(app)) throw new Error(`the viewer build did not produce ${app}`)
    const seconds = (performance.now() - buildStarted) / 1000
    await writeJson(join(entry, 'record.json'), { key, inputs, reasons, seconds, builtAt: new Date().toISOString() })
    log(`nuib dev: built the viewer in ${seconds.toFixed(1)}s, cached as ${entry}`)
    built = true
  }
  if (last?.key !== key) await writeJson(join(root, 'last.json'), { key, inputs })

  const staged = await platform.stage({ entry, app, artifact, manifest, data, log })
  log(`nuib dev: viewer data: ${data.surfaces.length} surfaces, ${presetCount} presets, ${problems.length} invalid`)
  const opened = await platform.open({ app: staged, bundleId: inputs.bundleId, name: manifest.artifact.name, url: options.url, device, log })
  const seconds = (performance.now() - started) / 1000
  log(`nuib dev: viewer open in ${seconds.toFixed(1)}s (${built ? 'built' : 'reused'})`)
  return { built, cacheEntry: entry, problems, device: opened.device, seconds }
}
