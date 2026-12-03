import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { readJson, writeJson } from '../cache'
import type { AndroidHost } from '../config'
import { run } from '../process'
import { defaultAdb, findGradleSettings, pickAndroidDevice, requireDeclared, restartApp } from '../platform/android'
import { appFingerprint, type HostBuild, type HostBuildRequest, type HostInstallRequest, type HostPlan, type HostPrepareRequest, type HostTools } from './index'

/**
 * Android half of `nuib dev android`: builds the host's debug APK with the host's own Gradle wrapper
 * (`:<module>:assembleDebug`, module `app` unless `hosts.android.module`), where `nuib link`'s init script makes the
 * artifact resolve from the local dev repository. The application id is read from the build output
 * (`output-metadata.json`), never configured. The APK is installed with adb unless the same APK is installed, the
 * dev server port is reversed (`adb reverse`), and the launcher activity is started.
 */
export type Exec = (command: string[]) => Promise<string>
export type RunLogged = (command: string[], log: string) => Promise<void>

const VARIANT_ASSET = 'assets/nitro-ui-brownfield/variant'

export function androidHost(
  exec: Exec = (command) => run(command),
  runLogged: RunLogged = async (command, log) => void (await run(command, { log })),
  adb: string = defaultAdb(),
): HostTools {
  const shell = (serial: string) => (...command: string[]) => exec([adb, '-s', serial, 'shell', ...command])
  return {
    platform: 'android',

    async pickDevice(requested) {
      const serial = pickAndroidDevice(await exec([adb, 'devices']), requested)
      return { id: serial, name: serial }
    },

    async prepare(request: HostPrepareRequest): Promise<HostPlan> {
      const host = request.host as AndroidHost
      const root = await findGradleSettings(resolve(request.project, host.path))
      const gradlew = join(root, 'gradlew')
      if (!existsSync(gradlew)) throw new Error(`No Gradle wrapper at ${gradlew}: nuib dev android builds the host with its own wrapper`)
      // nuib link refuses this too, but only after packaging.
      if (request.android !== undefined) await requireDeclared(root, `${request.android.group}:${request.android.artifact}`)
      return { project: root, module: host.module ?? 'app' }
    },

    async build(request: HostBuildRequest): Promise<HostBuild> {
      const root = request.plan.project
      const module = request.plan.module!
      const gradlew = join(root, 'gradlew')
      const log = join(request.project, '.nuib', 'cache', 'host', 'android', 'build.log')
      request.log(`nuib dev: building :${module}:assembleDebug of ${root} (log ${log})`)
      await runLogged([gradlew, '-p', root, '--console=plain', `:${module}:assembleDebug`], log)
      const outputs = join(root, ...module.split(':'), 'build', 'outputs', 'apk', 'debug')
      const built = apkFromMetadata(await readFile(join(outputs, 'output-metadata.json'), 'utf8'), outputs)
      let variant = '(none)'
      try {
        variant = (await exec(['unzip', '-p', built.app, VARIANT_ASSET])).trim() || '(none)'
      } catch {}
      if (variant !== 'dev') {
        throw new Error(
          `${built.app} carries ${variant === '(none)' ? `no ${VARIANT_ASSET}` : `the ${variant} variant`}, not the dev one: does :${module} depend on the artifact of ${request.name}?`,
        )
      }
      return built
    },

    async install(request: HostInstallRequest) {
      const records = join(request.project, '.nuib', 'cache', 'host', 'android', 'installed.json')
      const fingerprint = await appFingerprint(request.app)
      const installed = (await readJson<Record<string, { appId: string; fingerprint: string }>>(records)) ?? {}
      const previous = installed[request.device.id]
      if (previous?.appId === request.appId && previous.fingerprint === fingerprint && (await isInstalled(shell(request.device.id), request.appId))) {
        request.log(`nuib dev: ${request.appId} on ${request.device.id} is this build already; not reinstalled`)
        return 'reused'
      }
      await exec([adb, '-s', request.device.id, 'install', '-r', request.app])
      request.log(`nuib dev: installed ${request.appId} on ${request.device.id}`)
      await writeJson(records, { ...installed, [request.device.id]: { appId: request.appId, fingerprint } })
      return 'installed'
    },

    async forward({ device, port, log }) {
      await exec([adb, '-s', device.id, 'reverse', `tcp:${port}`, `tcp:${port}`])
      log(`nuib dev: reversed tcp:${port} on ${device.id} to this computer`)
    },

    async launch({ device, appId, log }) {
      await restartApp(shell(device.id), appId)
      log(`nuib dev: launched ${appId} on ${device.id}`)
    },
  }
}

async function isInstalled(shell: (...command: string[]) => Promise<string>, appId: string): Promise<boolean> {
  try {
    return (await shell('pm', 'path', appId)).includes('package:')
  } catch {
    return false
  }
}

/** The APK and application id of a debug build, from AGP's `output-metadata.json`. */
export function apkFromMetadata(metadataJson: string, outputs: string): HostBuild {
  const metadata = JSON.parse(metadataJson) as { applicationId?: string; elements?: { outputFile?: string }[] }
  const files = (metadata.elements ?? []).map((element) => element.outputFile).filter((file): file is string => file !== undefined)
  if (metadata.applicationId === undefined || files.length !== 1) {
    throw new Error(`${join(outputs, 'output-metadata.json')} does not name one APK and its application id`)
  }
  return { app: join(outputs, files[0]!), appId: metadata.applicationId }
}
