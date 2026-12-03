import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, relative } from 'node:path'
import { run } from '../process'
import type { Variant } from '../variant'
import { VIEWER_ID_PREFIX } from '../viewer/cache'
import type { AttachRequest, AttachResult, DetachRequest, LinkRecord, LinkRequest, PlatformTools } from './index'

/**
 * Android half of the pairing (the viewer of `nuib dev android --viewer`) and of `nuib link`.
 *
 * attach/detach work on a connected emulator or device (adb). The pairing is the one-line file `files/dev-server` in
 * the app's data, which the library's development build reads at `configure`
 * (packages/nitro-ui-brownfield/android/src/development). adb writes it with `run-as`, which works only for a
 * debuggable app. The app to pair is found by the asset `nitro-ui-brownfield/variant` that every packaged AAR
 * carries: adb reads it from each installed APK with the device's `unzip`, so a release build is refused before
 * anything is written. For a server on this computer (`localhost`), attach runs `adb reverse` for its port.
 *
 * link writes one Gradle init script, `<Gradle user home>/init.d/nuib-link-<hash>.gradle` (the Gradle user home is
 * `$GRADLE_USER_HOME`, else `~/.gradle`). Gradle runs every script there for every build; this one acts only on the
 * build whose root directory is the app's, and there it resolves the artifact's module, and only it, from the local
 * Maven repository `nuib package` wrote (a dependency substitution in Gradle). The app's build files are never touched.
 * unlink deletes that file.
 */
export type Exec = (command: string[]) => Promise<string>

export interface AndroidToolsOptions {
  /** The adb executable (default: `$ANDROID_HOME/platform-tools/adb`, else `adb` on the PATH). */
  adb?: string
  /** Where init scripts go: `<gradleUserHome>/init.d` (default: `$GRADLE_USER_HOME`, else `~/.gradle`). */
  gradleUserHome?: string
}

const VARIANT_ASSET = 'assets/nitro-ui-brownfield/variant'

/** `$ANDROID_HOME/platform-tools/adb`, else `adb` on the PATH. */
export function defaultAdb(): string {
  return process.env.ANDROID_HOME !== undefined ? join(process.env.ANDROID_HOME, 'platform-tools', 'adb') : 'adb'
}

/** Stops the app and starts its launcher activity (the pairing and `nuib dev android` use it). */
export async function restartApp(shell: (...command: string[]) => Promise<string>, app: string): Promise<void> {
  await shell('am', 'force-stop', app)
  const resolved = (await shell('cmd', 'package', 'resolve-activity', '--brief', '-c', 'android.intent.category.LAUNCHER', app))
    .trim()
    .split('\n')
    .at(-1)
    ?.trim()
  if (resolved !== undefined && resolved.includes('/')) await shell('am', 'start', '-n', resolved)
  else await shell('monkey', '-p', app, '-c', 'android.intent.category.LAUNCHER', '1')
}

export function androidTools(exec: Exec = (command) => run(command), options: AndroidToolsOptions = {}): PlatformTools {
  const adb = options.adb ?? defaultAdb()
  const gradleUserHome = options.gradleUserHome ?? process.env.GRADLE_USER_HOME ?? join(homedir(), '.gradle')

  async function target(request: DetachRequest) {
    const serial = pickAndroidDevice(await exec([adb, 'devices']), request.device)
    const shell = (...command: string[]) => exec([adb, '-s', serial, 'shell', ...command])
    // One round trip: every third-party package with the variant asset in its base APK, as "<package> <variant>".
    const script = [
      'for p in $(pm list packages -3 | cut -d: -f2); do',
      'a=$(pm path "$p" | head -n 1 | cut -d: -f2);',
      `v=$(unzip -p "$a" ${VARIANT_ASSET} 2>/dev/null);`,
      '[ -n "$v" ] && echo "$p $v";',
      'done; true',
    ].join(' ')
    const apps: InstalledAndroidApp[] = []
    for (const line of (await shell(script)).split('\n')) {
      const [appId, variant] = line.trim().split(/\s+/)
      if (appId && variant) apps.push({ appId, variant: variant === 'dev' ? 'dev' : 'release' })
    }
    const app = pickAndroidApp(apps, request.app, request.name)
    try {
      await shell('run-as', app, 'true')
    } catch {
      throw new Error(`${app} is not debuggable, so nuib dev cannot write its pairing (adb run-as): install a debuggable build of the app`)
    }
    return { serial, app, shell }
  }

  async function restart(serial: string, app: string, shell: (...command: string[]) => Promise<string>, log: (line: string) => void) {
    await restartApp(shell, app)
    log(`restarted ${app} on ${serial}`)
  }

  return {
    platform: 'android',

    async attach(request: AttachRequest): Promise<AttachResult> {
      // The URL goes through the device's shell inside single quotes: only characters a URL needs.
      if (!/^https?:\/\/[A-Za-z0-9.\-[\]:]+(\/[A-Za-z0-9._~/-]*)?$/.test(request.url)) {
        throw new Error(`The dev server URL ${request.url} has characters nuib dev does not pass to the device shell`)
      }
      const { serial, app, shell } = await target(request)
      const url = new URL(request.url)
      if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
        const port = url.port || (url.protocol === 'https:' ? '443' : '80')
        await exec([adb, '-s', serial, 'reverse', `tcp:${port}`, `tcp:${port}`])
        request.log(`reversed tcp:${port} on ${serial} to this computer`)
      }
      await shell('run-as', app, 'sh', '-c', `'mkdir -p files && echo ${request.url} > files/dev-server'`)
      const pairing = androidPairingFile(app)
      request.log(`paired ${app} on ${serial} with ${request.url}: wrote ${pairing}`)
      await restart(serial, app, shell, request.log)
      return { device: serial, app, pairing }
    },

    async detach(request: DetachRequest): Promise<AttachResult> {
      const { serial, app, shell } = await target(request)
      await shell('run-as', app, 'rm', '-f', 'files/dev-server')
      const pairing = androidPairingFile(app)
      request.log(`unpaired ${app} on ${serial}: removed ${pairing}`)
      await restart(serial, app, shell, request.log)
      return { device: serial, app, pairing }
    },

    async link(request: LinkRequest): Promise<LinkRecord> {
      const settings = await findGradleSettings(request.target)
      const { group, artifact, version } = await readCoordinates(request.artifact)
      await requireDeclared(settings, `${group}:${artifact}`)
      const file = linkScriptFile(gradleUserHome, settings)
      await mkdir(join(gradleUserHome, 'init.d'), { recursive: true })
      await writeFile(file, initScript({ settings, repository: request.artifact, group, artifact, variant: request.variant }))
      request.log(`linked ${settings} to the local ${request.variant} artifact ${group}:${artifact}:${version} in ${request.artifact}`)
      request.log(`  changed: ${file} (a Gradle init script that acts only on this build); the app's build files are unchanged`)
      return { platform: 'android', target: request.target, project: settings, file, created: true, artifact: request.artifact, variant: request.variant }
    },

    async unlink(record: LinkRecord, log: (line: string) => void): Promise<void> {
      if (!existsSync(record.file)) {
        log(`nothing to undo: ${record.file} does not exist`)
        return
      }
      await rm(record.file)
      log(`unlinked ${record.project}: removed ${record.file}`)
    },
  }
}

// Device and app

/** The connected device to use: the only one, or the one `--device` names (its serial). */
export function pickAndroidDevice(devicesOutput: string, requested: string | undefined): string {
  const connected = devicesOutput
    .split('\n')
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter((fields) => fields.length >= 2 && fields[1] === 'device')
    .map((fields) => fields[0]!)
  const names = connected.join(', ')
  if (requested !== undefined) {
    if (!connected.includes(requested)) throw new Error(`No connected Android device is "${requested}" (connected: ${names || 'none'})`)
    return requested
  }
  if (connected.length === 0) throw new Error('No Android device is connected: start an emulator, then run the command again')
  if (connected.length > 1) throw new Error(`${connected.length} Android devices are connected (${names}): pass --device <serial>`)
  return connected[0]!
}

export interface InstalledAndroidApp {
  appId: string
  variant: 'dev' | 'release'
}

/** The app to pair: the one `--app` names, or the only installed app that embeds the artifact's dev variant. */
export function pickAndroidApp(apps: InstalledAndroidApp[], requested: string | undefined, name: string): string {
  const releaseError = (appId: string) =>
    new Error(
      `${appId} embeds the release variant of ${name}, which never reads a pairing. Link the dev variant (nuib link --dev --platform android <app>), rebuild and install the app, then attach again.`,
    )
  if (requested !== undefined) {
    const app = apps.find((candidate) => candidate.appId === requested)
    if (app === undefined) throw new Error(`${requested} is not installed on this device or does not embed ${name}`)
    if (app.variant !== 'dev') throw releaseError(app.appId)
    return app.appId
  }
  // The viewer (nuib dev, src/viewer/android.ts) embeds the dev variant too: without --app it is left out, as on iOS.
  const viewers = apps.filter((app) => app.appId.startsWith(VIEWER_ID_PREFIX)).map((app) => app.appId)
  apps = apps.filter((app) => !app.appId.startsWith(VIEWER_ID_PREFIX))
  const leftOut = viewers.length === 0 ? '' : ` (the viewer ${viewers.join(', ')} is left out; pass --app to pair it)`
  if (apps.length === 0) throw new Error(`No app on this device embeds ${name}${leftOut}: build and install the app first`)
  const dev = apps.filter((app) => app.variant === 'dev')
  if (dev.length === 1) return dev[0]!.appId
  if (dev.length > 1) throw new Error(`${dev.length} apps embed the dev variant of ${name} (${dev.map((app) => app.appId).join(', ')}): pass --app <application id>`)
  if (apps.length === 1) throw releaseError(apps[0]!.appId)
  throw new Error(`Every app that embeds ${name} embeds its release variant (${apps.map((app) => app.appId).join(', ')}): link the dev variant first`)
}

/** Where the library's development build reads the pairing: `Context.filesDir/dev-server`. */
export function androidPairingFile(app: string): string {
  return `/data/data/${app}/files/dev-server`
}

// Gradle

const SKIPPED = new Set(['node_modules', 'build', '.gradle', '.git', '.nitro', '.nuib', '.idea'])
const SETTINGS = ['settings.gradle.kts', 'settings.gradle']

/** The root of the app's Gradle build: `target` itself, or the one directory below it that has a settings file. */
export async function findGradleSettings(target: string): Promise<string> {
  const hasSettings = (directory: string) => SETTINGS.some((name) => existsSync(join(directory, name)))
  if (!existsSync(target)) throw new Error(`No Gradle settings file at ${target}`)
  if (hasSettings(target)) return target
  const found: string[] = []
  for (const entry of (await readdir(target)).sort()) {
    if (SKIPPED.has(entry) || entry.startsWith('.')) continue
    const path = join(target, entry)
    if ((await stat(path)).isDirectory() && hasSettings(path)) found.push(path)
  }
  if (found.length === 0) throw new Error(`No Gradle settings file at ${target} (looked one level below too)`)
  if (found.length > 1) throw new Error(`${found.length} Gradle builds under ${target} (${found.join(', ')}): pass the one to link`)
  return found[0]!
}

/** The one `group:artifact:version` a local Maven repository written by `nuib package` holds. */
export async function readCoordinates(repository: string): Promise<{ group: string; artifact: string; version: string }> {
  const poms: string[] = []
  if (existsSync(repository)) {
    for (const entry of await readdir(repository, { recursive: true, withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.pom')) poms.push(join(entry.parentPath, entry.name))
    }
  }
  if (poms.length !== 1) throw new Error(`Expected one artifact in the local repository ${repository}, found ${poms.length}`)
  const parts = relative(repository, poms[0]!).split('/')
  const [version, artifact] = [parts.at(-2)!, parts.at(-3)!]
  return { group: parts.slice(0, -3).join('.'), artifact, version }
}

/** Refuses a Gradle build that does not declare the artifact (`group:artifact`): there would be nothing to redirect. */
export async function requireDeclared(settings: string, module: string): Promise<void> {
  if (!(await declares(settings, module))) {
    throw new Error(`No build file under ${settings} declares ${module}: add the published dependency to the app first, then link`)
  }
}

/** True when a Gradle build file under `root` names `module` (`group:artifact`). */
async function declares(root: string, module: string): Promise<boolean> {
  const visit = async (directory: string, depth: number): Promise<boolean> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (SKIPPED.has(entry.name) || entry.name.startsWith('.')) continue
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        if (depth < 3 && (await visit(path, depth + 1))) return true
      } else if (/\.(gradle|gradle\.kts|toml)$/.test(entry.name) && (await readFile(path, 'utf8')).includes(module)) {
        return true
      }
    }
    return false
  }
  return visit(root, 0)
}

/** One init script per linked build, named after its root directory. */
export function linkScriptFile(gradleUserHome: string, settings: string): string {
  const hash = createHash('sha256').update(settings).digest('hex').slice(0, 12)
  return join(gradleUserHome, 'init.d', `nuib-link-${hash}.gradle`)
}

/**
 * The init script `nuib link` writes. For the build rooted at `settings` only, the artifact's module resolves from the
 * local repository and from no other repository (`exclusiveContent`). Builds that declare repositories in settings
 * (`dependencyResolutionManagement`) get it there; builds that declare them per project get it in every project.
 */
export function initScript(input: { settings: string; repository: string; group: string; artifact: string; variant: Variant }): string {
  const quote = (value: string) => value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")
  return `// Written by \`nuib link\` (nitro-ui-brownfield-cli). Undo with \`nuib unlink\`, which deletes this file.
// For the Gradle build at ${input.settings} only: ${input.group}:${input.artifact} resolves from the local
// ${input.variant} artifact in ${input.repository}, and from no other repository.
def linkedRoot = new File('${quote(input.settings)}').canonicalFile
def addLocalArtifact = { repositories ->
  repositories.exclusiveContent {
    forRepository { repositories.maven { name = 'nuibLink'; url = uri('${quote(input.repository)}') } }
    filter { includeModule('${quote(input.group)}', '${quote(input.artifact)}') }
  }
}
settingsEvaluated { settings ->
  if (settings.rootDir.canonicalFile != linkedRoot) return
  addLocalArtifact(settings.dependencyResolutionManagement.repositories)
  def mode = settings.dependencyResolutionManagement.repositoriesMode.getOrNull()?.toString()
  if (mode != 'FAIL_ON_PROJECT_REPOS' && mode != 'PREFER_SETTINGS') {
    settings.gradle.beforeProject { project -> addLocalArtifact(project.repositories) }
  }
  logger.lifecycle('nuib link: ${quote(input.group)}:${quote(input.artifact)} resolves from ${quote(input.repository)} (${input.variant})')
}
`
}
