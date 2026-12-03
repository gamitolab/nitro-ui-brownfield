import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { readJson, writeJson } from '../cache'
import type { IosHost } from '../config'
import { run } from '../process'
import { findXcodeProject, pickDevice, requirePackageDependency } from '../platform/ios'
import { VARIANT_INFO_KEY } from '../variant'
import { appFingerprint, type HostBuild, type HostBuildRequest, type HostDevice, type HostInstallRequest, type HostPlan, type HostPrepareRequest, type HostTools } from './index'

/**
 * iOS half of `nuib dev ios`: builds the host's Xcode project for the booted simulator through the
 * project's own workspace (`<App>.xcodeproj/project.xcworkspace`, where `nuib link` put the local package override;
 * `-project` would ignore it), installs it with `simctl` unless the same build is installed, and launches it.
 *
 * The scheme is `hosts.ios.scheme`, or the project's only shared scheme (read from `xcshareddata/xcschemes`, which
 * needs no package resolution), or, without shared schemes, the only one `xcodebuild -list` reports; the
 * configuration `hosts.ios.configuration`, else Debug. All of it is resolved in `prepare`, before packaging. Derived data lives in `<project>/.nuib/cache/host/ios/`, one directory per host project, so later runs build
 * incrementally and reuse the installed build when nothing changed.
 */
export type Exec = (command: string[]) => Promise<string>
/** Runs a long command with its output appended to `log` (a file). */
export type RunLogged = (command: string[], log: string) => Promise<void>

export function iosHost(exec: Exec = (command) => run(command), runLogged: RunLogged = async (command, log) => void (await run(command, { log }))): HostTools {
  return {
    platform: 'ios',

    async pickDevice(requested) {
      const device = pickDevice(await exec(['xcrun', 'simctl', 'list', 'devices', 'booted', '-j']), requested)
      return { id: device.udid, name: device.name }
    },

    async prepare(request: HostPrepareRequest): Promise<HostPlan> {
      const host = request.host as IosHost
      const xcodeproj = await findXcodeProject(resolve(request.project, host.path))
      // nuib link refuses this too, but only after packaging.
      await requirePackageDependency(xcodeproj, request.name)
      const scheme = host.scheme ?? (await detectScheme(exec, xcodeproj, request.name))
      return { project: xcodeproj, scheme, configuration: host.configuration ?? 'Debug' }
    },

    async build(request: HostBuildRequest): Promise<HostBuild> {
      const xcodeproj = request.plan.project
      const scheme = request.plan.scheme!
      const configuration = request.plan.configuration!
      const root = hostCacheDirectory(request.project, xcodeproj)
      const arguments_ = [
        '-workspace', join(xcodeproj, 'project.xcworkspace'),
        '-scheme', scheme,
        '-configuration', configuration,
        '-destination', `id=${request.device.id}`,
        '-derivedDataPath', join(root, 'dd'),
        'CODE_SIGNING_ALLOWED=NO',
      ]
      const log = join(root, 'build.log')
      request.log(`nuib dev: building ${scheme} (${configuration}) for ${request.device.name} (log ${log})`)
      await runLogged(['xcodebuild', ...arguments_, 'build'], log)
      const built = appFromBuildSettings(await exec(['xcodebuild', ...arguments_, '-showBuildSettings', '-json']), scheme)
      // Xcode may keep an older copy of the framework (an incremental build can skip the embed step): make sure the app embeds the dev one.
      const plist = join(built.app, 'Frameworks', `${request.name}.framework`, 'Info.plist')
      let variant = '(none)'
      try {
        variant = (await exec(['plutil', '-extract', VARIANT_INFO_KEY, 'raw', plist])).trim()
      } catch {}
      if (variant !== 'dev') {
        throw new Error(
          `${built.app} embeds ${variant === '(none)' ? `no ${request.name}.framework with ${VARIANT_INFO_KEY}` : `the ${variant} variant of ${request.name}`}, not the dev one: ` +
            `does ${xcodeproj} depend on the Swift package ${request.name}? Delete ${join(root, 'dd')} and run nuib dev ios again.`,
        )
      }
      return built
    },

    async install(request: HostInstallRequest) {
      const records = join(request.project, '.nuib', 'cache', 'host', 'ios', 'installed.json')
      const fingerprint = await appFingerprint(request.app)
      const installed = (await readJson<Record<string, { appId: string; fingerprint: string }>>(records)) ?? {}
      const previous = installed[request.device.id]
      if (previous?.appId === request.appId && previous.fingerprint === fingerprint && (await isInstalled(exec, request.device, request.appId))) {
        request.log(`nuib dev: ${request.appId} on ${request.device.name} is this build already; not reinstalled`)
        return 'reused'
      }
      await exec(['xcrun', 'simctl', 'install', request.device.id, request.app])
      request.log(`nuib dev: installed ${request.appId} on ${request.device.name} (${request.device.id})`)
      await writeJson(records, { ...installed, [request.device.id]: { appId: request.appId, fingerprint } })
      return 'installed'
    },

    async forward() {
      // The simulator shares this computer's network: localhost is this computer.
    },

    async launch({ device, appId, log }) {
      try {
        await exec(['xcrun', 'simctl', 'terminate', device.id, appId])
      } catch {
        // Not running.
      }
      await exec(['xcrun', 'simctl', 'launch', device.id, appId])
      log(`nuib dev: launched ${appId} on ${device.name}`)
    },
  }
}

async function isInstalled(exec: Exec, device: HostDevice, appId: string): Promise<boolean> {
  try {
    await exec(['xcrun', 'simctl', 'get_app_container', device.id, appId, 'app'])
    return true
  } catch {
    return false
  }
}

/**
 * The scheme to build without `hosts.ios.scheme`. Shared schemes are files in the project, so they are read without
 * xcodebuild: `xcodebuild -list` resolves the project's Swift packages first and fails while the artifact's local
 * package is not built yet (a fresh checkout). Without shared schemes, -list is the only source.
 */
async function detectScheme(exec: Exec, xcodeproj: string, artifact: string): Promise<string> {
  const shared = join(xcodeproj, 'xcshareddata', 'xcschemes')
  if (existsSync(shared)) {
    const schemes = (await readdir(shared)).filter((file) => file.endsWith('.xcscheme')).map((file) => file.slice(0, -'.xcscheme'.length)).sort()
    if (schemes.length > 0) return onlyScheme(JSON.stringify({ project: { schemes } }), xcodeproj, artifact)
  }
  let list: string
  try {
    list = await exec(['xcodebuild', '-list', '-json', '-project', xcodeproj])
  } catch (error) {
    throw new Error(
      `Could not list the schemes of ${xcodeproj} (${(error as Error).message.split('\n')[0]}): name the scheme in brownfield.hosts.ios, for example "hosts": {"ios": {"path": "…", "scheme": "App"}}`,
    )
  }
  return onlyScheme(list, xcodeproj, artifact)
}

/** `<project>/.nuib/cache/host/ios/<hash of the Xcode project path>`: derived data and the build log of one host. */
export function hostCacheDirectory(project: string, xcodeproj: string): string {
  return join(project, '.nuib', 'cache', 'host', 'ios', createHash('sha256').update(xcodeproj).digest('hex').slice(0, 12))
}

/**
 * The scheme to build when `hosts.ios.scheme` is absent: the project's only one. `xcodebuild -list` also lists
 * the schemes of the project's Swift packages, among them the artifact's own (`artifact`), which is left out.
 */
export function onlyScheme(listJson: string, xcodeproj: string, artifact: string): string {
  const schemes = ((JSON.parse(listJson) as { project?: { schemes?: string[] } }).project?.schemes ?? []).filter((scheme) => scheme !== artifact)
  if (schemes.length === 1) return schemes[0]!
  throw new Error(
    `${xcodeproj} has ${schemes.length === 0 ? 'no scheme' : `${schemes.length} schemes (${schemes.join(', ')})`}: name the one to build in brownfield.hosts.ios, for example "hosts": {"ios": {"path": "…", "scheme": "${schemes[0] ?? 'App'}"}}`,
  )
}

/** The app product of a build (`xcodebuild -showBuildSettings -json`): its path and bundle id. */
export function appFromBuildSettings(settingsJson: string, scheme: string): HostBuild {
  const targets = JSON.parse(settingsJson) as { buildSettings: Record<string, string> }[]
  const app = targets.map((target) => target.buildSettings).find((settings) => settings.WRAPPER_EXTENSION === 'app')
  if (app === undefined) throw new Error(`The scheme ${scheme} builds no app (no target with WRAPPER_EXTENSION app)`)
  return { app: join(app.TARGET_BUILD_DIR!, app.WRAPPER_NAME!), appId: app.PRODUCT_BUNDLE_IDENTIFIER! }
}
