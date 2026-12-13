import { Android, iOS, type HybridObject } from 'nitro-core'
import type { ViewController } from 'nitro-ui-renderer/hybrids'

export * from '#nitro/SurfaceRegistry'

/** Typed cause of a contained surface failure. */
export type SurfaceFailureCause =
  | 'bundle-missing'
  | 'fingerprint-mismatch'
  | 'evaluation-error'
  | 'surface-not-registered'
  | 'render-exception'

/** Sent by native when a host opens. */
export type SurfaceMountRequest = {
  surfaceId: string
  name: string
  /** Compact JSON of the descriptor props, already validated by native. */
  propsJson: string
}

/** Sent by JS when a surface fails. */
export type SurfaceFailureReport = {
  surfaceId: string
  cause: SurfaceFailureCause
  message: string
  stack: string | undefined
}

/** Bridge between native surface hosts and the JS surface registry. */
@Android({
  language: 'kotlin',
  implementation: { className: 'HybridSurfaceRegistry' },
})
@iOS({
  language: 'swift',
  implementation: { className: 'HybridSurfaceRegistry' },
})
export declare class SurfaceRegistry extends HybridObject {
  /**
   * Installs the JS handlers for this runtime. Called once when `nitro-ui-brownfield` is evaluated.
   * A second call replaces the previous handlers. Native clears them when it destroys the runtime.
   */
  static installHandlers(
    mount: (request: SurfaceMountRequest, controller: ViewController) => void,
    update: (surfaceId: string, propsJson: string) => void,
    unmount: (surfaceId: string) => void,
  ): void

  /**
   * Installs the functions native calls about the runtime and its surfaces. Called once when `nitro-ui-brownfield`
   * is evaluated, right after `installHandlers`. Native forgets them when it creates or destroys a runtime.
   * - `activityChanged`: a mounted surface's activity; sent right after each mount and after each change while mounted.
   * - `runtimeWillDestroy`: called synchronously, while JavaScript is alive, before native drops the handlers.
   */
  static installObservers(
    activityChanged: (surfaceId: string, isActive: boolean) => void,
    runtimeWillDestroy: () => void,
  ): void

  /** The root of `surfaceId` committed for the first time. Later calls for the same id are ignored. */
  static reportReady(surfaceId: string): void

  /** The surface failed. Native moves it to `failed`. Reports for unknown or closed ids are ignored. */
  static reportFailed(report: SurfaceFailureReport): void
}
