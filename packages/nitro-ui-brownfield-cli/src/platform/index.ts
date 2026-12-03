import type { Platform } from '../config'
import type { Variant } from '../variant'
import { androidTools } from './android'
import { iosTools } from './ios'

/**
 * What the pairing (the viewer of `nuib dev <platform> --viewer`) and `nuib link` need from a platform. The commands (commands/dev.ts, commands/link.ts) are
 * platform-neutral; each platform implements this interface in its own file (ios.ts, android.ts).
 */
export interface PlatformTools {
  readonly platform: Platform
  /**
   * Pairs an installed app with a dev server: stores `url` where the library's development build reads it, then
   * relaunches the app so it boots from the server's scripts.
   */
  attach(request: AttachRequest): Promise<AttachResult>
  /** Removes the stored pairing and relaunches the app, which then starts from its embedded content again. */
  detach(request: DetachRequest): Promise<AttachResult>
  /**
   * Makes the native app at `target` use the local artifact at `artifact` instead of its published dependency,
   * without editing the native project file. Returns what it changed, for `unlink`.
   */
  link(request: LinkRequest): Promise<LinkRecord>
  /** Undoes `link`: removes exactly what it added. */
  unlink(record: LinkRecord, log: (line: string) => void): Promise<void>
}

export interface DetachRequest {
  /** The artifact's name (`brownfield.name`): finds the app that embeds it. */
  name: string
  /** A simulator UDID or name, an emulator serial; required when several are running. */
  device?: string
  /** The app's bundle id or application id; required when several apps embed the artifact. */
  app?: string
  log: (line: string) => void
}

export interface AttachRequest extends DetachRequest {
  /** The dev server's URL, as the app reaches it. */
  url: string
}

export interface AttachResult {
  device: string
  app: string
  /** Where the pairing is stored on the device. */
  pairing: string
}

export interface LinkRequest {
  /** The native app: a directory or the project itself. */
  target: string
  /** The locally published artifact: for iOS the SwiftPM wrapper package directory. */
  artifact: string
  name: string
  variant: Variant
  log: (line: string) => void
}

export interface LinkRecord {
  platform: Platform
  target: string
  /** The native project the override applies to. */
  project: string
  /** The one file `link` wrote. */
  file: string
  /** `link` created that file (unlink deletes it again when nothing else was added to it). */
  created: boolean
  artifact: string
  variant: Variant
  /**
   * The `nuib dev ios|android` process that made this link and undoes it when it ends. Absent for a link made
   * with `nuib link`, which stays until `nuib unlink`. A link whose owner is no longer running is repaired by the next
   * `nuib dev`.
   */
  owner?: { command: 'nuib dev'; pid: number }
}

export class NotImplementedError extends Error {
  override name = 'NotImplementedError'
}

export function platformTools(platform: Platform): PlatformTools {
  return platform === 'ios' ? iosTools() : androidTools()
}
