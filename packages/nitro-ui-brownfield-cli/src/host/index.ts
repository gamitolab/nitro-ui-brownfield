import { readdir, readFile, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'
import type { AndroidHost, IosHost, Platform } from '../config'
import { androidHost } from './android'
import { iosHost } from './ios'
import { createHash } from 'node:crypto'

/**
 * What `nuib dev ios|android` needs to build, install and open the host app (`brownfield.hosts.<platform>`) on a
 * simulator or emulator. The command (commands/dev.ts) is platform-neutral; each platform implements this
 * interface in its own file (ios.ts, android.ts). The host is linked to the dev artifact before `build` runs
 * (`nuib link --dev`), so the build resolves the local dev variant.
 */
export interface HostTools {
  readonly platform: Platform
  /** The booted simulator or connected emulator: the one `requested` names, or the only one. Called first. */
  pickDevice(requested: string | undefined): Promise<HostDevice>
  /**
   * Finds the host's project and what its build needs (iOS: scheme and configuration; Android: wrapper and module)
   * before nuib dev packages anything, so a wrong path or an ambiguous scheme stops the command at once.
   * Nothing here may depend on the artifact being built or linked.
   */
  prepare(request: HostPrepareRequest): Promise<HostPlan>
  /** Builds the host for the device and checks that it embeds the dev variant. */
  build(request: HostBuildRequest): Promise<HostBuild>
  /** Installs the build, unless the same build is already installed on that device ("reused"). */
  install(request: HostInstallRequest): Promise<'installed' | 'reused'>
  /** Makes `localhost:<port>` on the device reach this computer (Android: adb reverse; iOS: nothing to do). */
  forward(request: { device: HostDevice; port: number; log: (line: string) => void }): Promise<void>
  /** Launches the app (stopping a running instance first). */
  launch(request: { device: HostDevice; appId: string; log: (line: string) => void }): Promise<void>
}

export interface HostDevice {
  /** Simulator UDID or emulator serial. */
  id: string
  name: string
}

export interface HostPrepareRequest {
  /** The React project (paths in `host` are relative to it; caches go under its `.nuib/`). */
  project: string
  /** The artifact's name (`brownfield.name`). */
  name: string
  /** Android: the artifact's coordinates (`brownfield.android`), which the host's build must declare. */
  android?: { group: string; artifact: string }
  host: IosHost | AndroidHost
  log: (line: string) => void
}

/** What `prepare` resolved, handed to `build`. */
export interface HostPlan {
  /** The `.xcodeproj` (iOS) or the Gradle build's root directory (Android). */
  project: string
  /** iOS: the scheme and configuration to build. */
  scheme?: string
  configuration?: string
  /** Android: the application module. */
  module?: string
}

export interface HostBuildRequest extends HostPrepareRequest {
  plan: HostPlan
  device: HostDevice
}

export interface HostBuild {
  /** The built app: the `.app` directory or the `.apk` file. */
  app: string
  /** Bundle id or application id, read from the build. */
  appId: string
}

export interface HostInstallRequest extends HostBuild {
  project: string
  device: HostDevice
  log: (line: string) => void
}

export function hostTools(platform: Platform): HostTools {
  return platform === 'ios' ? iosHost() : androidHost()
}

/** SHA-256 over every file of an app (relative path and bytes), to tell whether the installed build is this one. */
export async function appFingerprint(path: string): Promise<string> {
  const hasher = createHash('sha256')
  if ((await stat(path)).isFile()) return hasher.update(await readFile(path)).digest('hex')
  const files = (await readdir(path, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
  for (const file of files) {
    hasher.update(`${relative(path, file)}\0`)
    hasher.update(await readFile(file))
    hasher.update('\0')
  }
  return hasher.digest('hex')
}
