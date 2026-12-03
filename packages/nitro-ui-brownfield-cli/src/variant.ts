import { join } from 'node:path'
import type { Platform } from './config'

/**
 * The two artifacts of one project. Same name, same public API, same embedded release content:
 *
 * - `release`: the native app's normal dependency, in every build configuration, Debug included. It never reads a
 *   pairing and never contacts a server.
 * - `dev`: adds the development runtime pieces (NitroUIDev and the library's development loading). It starts
 *   from the embedded release content unless its dev server answers: it records `http://localhost:<dev.port>`
 *   and a pairing file overrides that URL. Used through `nuib dev ios|android` (which links it), `nuib link --dev`
 *   or a development build of the native app; never shipped.
 *
 * The variant cannot follow the app's Debug/Release configuration: SwiftPM cannot pick a binary target by
 * configuration. So it is a separate artifact the app is pointed at.
 */
export type Variant = 'release' | 'dev'
export const VARIANTS: readonly Variant[] = ['release', 'dev']

/** The key the variant is recorded under in the framework's Info.plist (the pairing and `nuib dev ios` read it). */
export const VARIANT_INFO_KEY = 'NitroUIBrownfieldVariant'

/**
 * Where the dev variant records the dev server it tries at launch (the contract with the library's development
 * loading): iOS, this key in the framework's Info.plist; Android, the one-line asset [DEV_SERVER_ASSET]. The release
 * variant carries neither. A pairing (launch argument, pairing file) takes precedence over it.
 */
export const DEV_SERVER_INFO_KEY = 'NitroUIBrownfieldDevServerURL'
export const DEV_SERVER_ASSET = 'assets/nitro-ui-brownfield/dev-server'

/** The URL the dev variant records: the dev server on this computer at `port` (`brownfield.dev.port`). */
export function devServerUrl(port: number): string {
  return `http://localhost:${port}`
}

export function parseVariant(value: string): Variant {
  if (value !== 'release' && value !== 'dev') throw new Error(`--variant must be release or dev, got "${value}"`)
  return value
}

/** Default output: the dev variant gets its own, so it never replaces the release package an app references. */
export function defaultOutDirectory(project: string, variant: Variant): string {
  return join(project, '.nuib', variant === 'dev' ? 'out-dev' : 'out')
}

/** Checks the platforms being packaged; both platforms have both variants. `nuib package` passes the variant to each step. */
export function checkVariantPlatforms(_variant: Variant, platforms: Platform[]): void {
  for (const platform of platforms) if (platform !== 'ios' && platform !== 'android') throw new Error(`Unknown platform ${platform}`)
}

/**
 * xcodebuild settings of the variant's engine build. Both build the Release configuration, so Hermes, the engine's
 * C++ and the embedded content are the release ones. The dev variant also defines the Swift condition `DEBUG` for
 * every Swift target: NitroUIDev and the library's development loading compile only under it. The C and C++ keep
 * `NDEBUG`.
 */
export function iosBuildSettings(variant: Variant): string[] {
  // `$(inherited)` keeps each target's own conditions: SwiftPM passes package traits through this setting (simdutf's
  // UTF8 and UTF16), and replacing it drops them.
  return variant === 'dev' ? ['SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) DEBUG'] : []
}
