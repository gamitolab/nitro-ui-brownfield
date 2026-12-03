import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readJson, writeJson } from '../cache'
import { packageCommand } from '../commands/package'
import { androidTools, pickAndroidDevice } from '../platform/android'
import { run } from '../process'
import { VIEWER_TEMPLATES, type ViewerInputs, type ViewerManifest } from './cache'
import type { BuildRequest, Log, OpenRequest, StageRequest, ViewerData, ViewerPlatform } from './index'

/**
 * Android viewer. The template (`viewer/android`) is a Gradle app (Views, no Compose) with instrumented tests. Its
 * only dependency is the artifact's dev AAR, resolved by coordinate from the local Maven repository `nuib package`
 * wrote; it uses only the artifact's public API. What varies per project is written at render time:
 *
 * - `viewer.properties`: the repository, the coordinate, the viewer's application id and minimum SDK;
 * - `app/src/generated/java/dev/nitroui/brownfield/viewer/artifact/Artifact.kt`: the typed catalogue's names and `start`;
 * - `app/src/main/assets/viewer.json`: the data at build time (a staged APK always gets the current one).
 *
 * Built once per cache key with Gradle (`assembleDebug`). The AAR's classes are dexed into the APK, so they cannot be
 * swapped like the iOS framework; everything else of the artifact can. At every `nuib dev` the cached APK is copied
 * and the copy gets the current AAR's assets (the embedded content `main.js` and the variant marker), its native
 * libraries (engine and compiled framework) and `viewer.json`, then it is aligned and signed with the SDK's default debug
 * key. So a contract or content change needs no Gradle build; only the facade classes stay those of the build, and a
 * surface the build's catalogue lacks is listed from the data and opens through a descriptor like any other.
 */
export type Exec = (command: string[]) => Promise<string>

export interface AndroidViewerOptions {
  /** The adb executable (default: `$ANDROID_HOME/platform-tools/adb`, else `adb`). */
  adb?: string
  /** The build-tools directory with zipalign and apksigner (default: the newest under `$ANDROID_HOME/build-tools`). */
  buildTools?: string
  /** The debug keystore staged copies are re-signed with (default: the Android SDK's, see defaultDebugKeystore). */
  debugKeystore?: string
}

/** The Android ABI the viewer is packaged for (an Apple silicon emulator; `nuib package`'s default too). */
export const VIEWER_ABI = 'arm64-v8a'

/** Where the viewer's artifact goes: apart from `.nuib/out` and `.nuib/out-dev`, which apps reference. */
export function viewerArtifactDirectory(project: string): string {
  return join(project, '.nuib', 'viewer', 'android', 'artifact')
}

/**
 * The keystore every viewer APK is signed with, so a staged copy installs over the previous one: the Android SDK's
 * default debug key, which Gradle creates on the first debug build and signs the viewer's build with (the template has
 * no signing configuration). Its store and key password are the SDK's documented debug default.
 */
export function defaultDebugKeystore(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return join(env.ANDROID_USER_HOME ?? join(home, '.android'), 'debug.keystore')
}

export function androidViewer(exec: Exec = (command) => run(command), options: AndroidViewerOptions = {}): ViewerPlatform {
  const androidHome = process.env.ANDROID_HOME
  const adb = options.adb ?? (androidHome !== undefined ? join(androidHome, 'platform-tools', 'adb') : 'adb')
  const tools = async () => options.buildTools ?? (await newestBuildTools(androidHome))
  const keystore = options.debugKeystore ?? defaultDebugKeystore()

  return {
    platform: 'android',
    template: VIEWER_TEMPLATES.android,
    appFile: 'Viewer.apk',

    async packageArtifact({ project, log }) {
      const out = viewerArtifactDirectory(project)
      const { manifest } = await packageCommand(
        { project, platform: 'android', variant: 'dev', out, iosSlices: [], androidAbis: [VIEWER_ABI], iosExportList: false },
        (line) => log(`  ${line}`),
      )
      const android = (manifest.platforms as { android?: { repository: string } }).android
      if (android === undefined) throw new Error('nuib package wrote no Android output for the viewer')
      return { manifest: manifest as unknown as ViewerManifest, artifact: join(out, android.repository) }
    },

    async build(request: BuildRequest) {
      const projectDirectory = join(request.entry, 'project')
      await renderProject(projectDirectory, request.artifact, request.manifest, request.inputs, request.data)
      const logFile = join(request.entry, 'build.log')
      request.log(`nuib dev: gradle assembleDebug (log ${logFile})`)
      await run([join(projectDirectory, 'gradlew'), '-p', projectDirectory, '--console=plain', ':app:assembleDebug'], { log: logFile })
      await cp(join(projectDirectory, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'), request.app)
      // What the APK's classes were built from: stage says when the facade (the typed catalogue) is older.
      await writeJson(join(request.entry, 'android.json'), { facade: facadeHash(request.manifest), coordinate: androidSection(request.manifest).coordinate })
      // The build products are large and not needed again: the APK is copied at every run.
      await rm(join(projectDirectory, 'app', 'build'), { recursive: true, force: true })
      await rm(join(projectDirectory, '.gradle'), { recursive: true, force: true })
    },

    async stage(request: StageRequest) {
      const directory = join(request.entry, 'staged')
      await rm(directory, { recursive: true, force: true })
      const files = join(directory, 'files')
      await mkdir(files, { recursive: true })
      const unaligned = join(directory, 'unaligned.apk')
      const staged = join(directory, 'Viewer.apk')
      await cp(request.app, unaligned)

      // The current AAR's assets and native libraries replace those the APK was built with.
      const aar = aarPath(request.artifact, androidSection(request.manifest).coordinate)
      if (!existsSync(aar)) throw new Error(`No AAR at ${aar}: package the dev variant for Android first`)
      await exec(['unzip', '-q', '-o', aar, 'assets/*', 'jni/*', '-d', files])
      if (existsSync(join(files, 'jni'))) await rename(join(files, 'jni'), join(files, 'lib'))
      await mkdir(join(files, 'assets'), { recursive: true })
      await writeFile(join(files, 'assets', 'viewer.json'), `${JSON.stringify(request.data, null, 2)}\n`)
      // Native libraries stored, as the Android Gradle plugin packages them (loaded from the APK, page-aligned).
      if (existsSync(join(files, 'lib'))) await exec(['sh', '-c', 'cd "$1" && zip -q -r -0 "$2" lib', 'sh', files, unaligned])
      await exec(['sh', '-c', 'cd "$1" && zip -q -r "$2" assets', 'sh', files, unaligned])

      const buildTools = await tools()
      if (options.debugKeystore === undefined && !existsSync(keystore)) {
        throw new Error(`No debug keystore at ${keystore}: the viewer's Gradle build creates it; remove .nuib/viewer/android in the project and run nuib dev android again to rebuild the viewer`)
      }
      await exec([join(buildTools, 'zipalign'), '-P', '16', '-f', '4', unaligned, staged])
      await exec([
        join(buildTools, 'apksigner'), 'sign',
        '--ks', keystore, '--ks-pass', 'pass:android', '--key-pass', 'pass:android', '--ks-key-alias', 'androiddebugkey',
        staged,
      ])
      await rm(unaligned, { force: true })
      await rm(files, { recursive: true, force: true })

      const built = await readJson<{ facade: string }>(join(request.entry, 'android.json'))
      if (built !== undefined && built.facade !== facadeHash(request.manifest)) {
        request.log(
          `nuib dev: the viewer's typed catalogue is from an older facade (${built.facade.slice(0, 12)} → ${facadeHash(request.manifest).slice(0, 12)}); surfaces it lacks are listed from viewer.json and open through descriptors`,
        )
      }
      return staged
    },

    async pickDevice({ requested }) {
      return connectedEmulator(exec, adb, requested)
    },

    async open(request: OpenRequest) {
      // The device pickDevice chose, before any packaging or build.
      const serial = request.device
      const appId = androidApplicationId(request.bundleId)
      try {
        await exec([adb, '-s', serial, 'install', '-r', request.app])
      } catch (error) {
        // A viewer signed with another key (installed by hand, or from another checkout's template): replace it.
        if (!/INSTALL_FAILED_UPDATE_INCOMPATIBLE/.test((error as Error).message)) throw error
        // The id is fixed per artifact name, so this is usually another checkout's viewer; say so first.
        request.log(
          `nuib dev: warning: ${appId} on ${serial} is signed by another build (a viewer of another checkout or project whose brownfield.name is also ${request.name}, or one installed by hand); uninstalling it, with its data, to install this one`,
        )
        await exec([adb, '-s', serial, 'uninstall', appId])
        await exec([adb, '-s', serial, 'install', '-r', request.app])
      }
      request.log(`nuib dev: installed the viewer ${appId} on ${serial}`)
      // Pairing is the same as for any app built with the dev variant: the library reads files/dev-server at configure.
      await androidTools(exec, { adb }).attach({ name: request.name, device: serial, app: appId, url: request.url, log: request.log })
      return { device: serial }
    },
  }
}

/** The connected device for the viewer; the errors name `nuib dev`'s own option, `--device`. */
export async function connectedEmulator(exec: Exec, adb: string, requested: string | undefined): Promise<string> {
  return pickAndroidDevice(await exec([adb, 'devices']), requested)
}

/**
 * The shared viewer id (`dev.nitroui.brownfield.delivery.viewer.<name>`, the iOS bundle id) as a valid Android application id:
 * hyphens become underscores and a segment that starts with a digit gets a `v`.
 */
export function androidApplicationId(bundleId: string): string {
  return bundleId
    .split('.')
    .map((segment) => segment.replaceAll('-', '_'))
    .map((segment) => (/^[0-9_]/.test(segment) ? `v${segment}` : segment))
    .join('.')
}

interface AndroidSection {
  coordinate: string
  package: string
}

function androidSection(manifest: ViewerManifest): AndroidSection {
  const android = (manifest.platforms as { android?: AndroidSection }).android
  if (android?.coordinate === undefined || android.package === undefined) throw new Error('The manifest has no Android coordinate: package the dev variant for Android')
  return android
}

function facadeHash(manifest: ViewerManifest): string {
  return (manifest.hashes.android as unknown as { facade: string }).facade
}

/** The AAR of `group:artifact:version` inside a local Maven repository. */
export function aarPath(repository: string, coordinate: string): string {
  const [group, artifact, version] = coordinate.split(':')
  if (group === undefined || artifact === undefined || version === undefined) throw new Error(`Not a Maven coordinate: ${coordinate}`)
  return join(repository, ...group.split('.'), artifact, version, `${artifact}-${version}.aar`)
}

/** The newest build-tools directory (zipalign, apksigner) of the Android SDK. */
export async function newestBuildTools(androidHome: string | undefined): Promise<string> {
  if (androidHome === undefined) throw new Error('ANDROID_HOME is not set: the viewer needs the Android SDK build-tools (zipalign, apksigner)')
  const root = join(androidHome, 'build-tools')
  const versions = existsSync(root) ? (await readdir(root)).filter((name) => /^\d+(\.\d+)*$/.test(name)) : []
  const numeric = (version: string) => version.split('.').map(Number)
  versions.sort((a, b) => {
    const [x, y] = [numeric(a), numeric(b)]
    for (let index = 0; index < Math.max(x.length, y.length); index++) if ((x[index] ?? 0) !== (y[index] ?? 0)) return (x[index] ?? 0) - (y[index] ?? 0)
    return 0
  })
  const newest = versions.at(-1)
  if (newest === undefined) throw new Error(`No build-tools in ${root}: install them with sdkmanager "build-tools;36.0.0"`)
  return join(root, newest)
}

/**
 * Copies the template to `directory` and writes the project-specific parts: `viewer.properties` (local repository,
 * coordinate, application id, minimum SDK), the generated `Artifact.kt` and the data the app bundles by default.
 */
export async function renderProject(directory: string, repository: string, manifest: ViewerManifest, inputs: ViewerInputs, data: ViewerData): Promise<void> {
  await rm(directory, { recursive: true, force: true })
  await cp(VIEWER_TEMPLATES.android, directory, {
    recursive: true,
    filter: (source) => !/(^|\/)(build|\.gradle|\.kotlin|\.idea|local\.properties|\.DS_Store)(\/|$)/.test(source.slice(VIEWER_TEMPLATES.android.length)),
  })
  const android = androidSection(manifest)
  const [group, artifact] = android.coordinate.split(':')
  const escape = (value: string) => value.replaceAll('\\', '\\\\').replaceAll(':', '\\:').replaceAll('=', '\\=')
  const properties = {
    repository,
    group: group!,
    artifact: artifact!,
    coordinate: android.coordinate,
    applicationId: androidApplicationId(inputs.bundleId),
    minSdk: inputs.minimum,
  }
  await writeFile(
    join(directory, 'viewer.properties'),
    `# Written by nuib dev for the viewer of ${inputs.name} (dev variant).\n${Object.entries(properties).map(([key, value]) => `${key}=${escape(value)}\n`).join('')}`,
  )
  const sources = join(directory, 'app', 'src', 'generated', 'java', 'dev', 'nitroui', 'brownfield', 'viewer', 'artifact')
  await mkdir(sources, { recursive: true })
  await writeFile(join(sources, 'Artifact.kt'), artifactSource(inputs.name, android.package))
  await mkdir(join(directory, 'app', 'src', 'main', 'assets'), { recursive: true })
  await writeFile(join(directory, 'app', 'src', 'main', 'assets', 'viewer.json'), `${JSON.stringify(data, null, 2)}\n`)
}

export function artifactSource(name: string, kotlinPackage: string): string {
  return `// Generated by nuib dev for the viewer: the one project-specific source. It names the artifact's typed entry points.
package dev.nitroui.brownfield.viewer.artifact

import android.app.Application
import ${kotlinPackage}.${name}
import nitroui.brownfield.BootPolicy

object Artifact {
  /** The artifact's name (brownfield.name), which is also its entry object. */
  const val NAME = ${JSON.stringify(name)}

  /** The registered surface names, from the typed catalogue \`${name}.surfaces\`. */
  val catalogue: List<String>
    get() = ${name}.surfaces.map { it.surfaceName }

  /** Boots the runtime with the artifact's packaged content; a paired dev build loads the dev server instead. */
  fun start(application: Application, policy: BootPolicy) = ${name}.start(application, policy)
}
`
}

export type { Log }
