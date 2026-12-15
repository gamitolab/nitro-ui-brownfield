import { createElement, useLayoutEffect, type ReactElement, type ReactNode } from 'react'
import { parseSurfaceProps, type SurfaceProps } from './descriptor'
import type { SurfaceComponent, SurfaceRegistry } from './registry'
import { SurfaceContext } from './SurfaceContext'

/** Failure causes, as serialized in the Nitro spec. */
export type SurfaceFailureCause =
  | 'bundle-missing'
  | 'fingerprint-mismatch'
  | 'evaluation-error'
  | 'surface-not-registered'
  | 'render-exception'

/** Same shape as the spec's `SurfaceMountRequest`. */
export interface MountRequest {
  surfaceId: string
  name: string
  propsJson: string
}

/** Same shape as the spec's `SurfaceFailureReport`. */
export interface FailureReport {
  surfaceId: string
  cause: SurfaceFailureCause
  message: string
  stack: string | undefined
}

/**
 * States of a surface JavaScript tracks. A surface that fails or closes is deleted (API 2.4);
 * `described`, `failed`, `closed` and `suspended` are tracked by native.
 */
export type SurfaceJsState = 'mounting' | 'live'

/** Options passed to `renderRoot`. Extra keys (a future renderer option) are passed through unchanged. */
export interface SurfaceRootOptions {
  identifierPrefix?: string
  onUncaughtError?: (error: unknown, info: { componentStack?: string }) => void
}

/** The part of the renderer's root handle the handlers use. */
export interface SurfaceRootHandle {
  render(element: ReactElement): void
  unmount(): void
  /**
   * Runs `fn`; React updates it schedules in this root are committed before it returns. Optional: a renderer whose
   * root handle does not have it still mounts surfaces; then {@linkcode SurfaceHandlers.flushSurface} runs `fn`
   * plainly and counts the call in {@linkcode SurfaceHandlers.flushUnavailableCount}.
   */
  flushSync?<T>(fn: () => T): T
}

export interface SurfaceHandlerDependencies<Controller> {
  registry: SurfaceRegistry
  renderRoot: (element: ReactElement, controller: Controller, options: SurfaceRootOptions) => SurfaceRootHandle
  /** Extra `renderRoot` options merged into every mount, e.g. a synchronous first commit once the renderer has one. */
  rootOptions?: Partial<SurfaceRootOptions> & Record<string, unknown>
  reportReady: (surfaceId: string) => void
  reportFailed: (report: FailureReport) => void
  /** A surface's entry was deleted (unmount or failure): its root is gone or going. Called once per entry. */
  onSurfaceRemoved?: (surfaceId: string) => void
  warn?: (message: string) => void
}

export interface SurfaceHandlers<Controller> {
  mount(request: MountRequest, controller: Controller): void
  update(surfaceId: string, propsJson: string): void
  unmount(surfaceId: string): void
  /** JavaScript-side state of a surface; `undefined` when it is not mounted (never seen, failed or closed). */
  stateOf(surfaceId: string): SurfaceJsState | undefined
  /**
   * Runs `fn`; React updates it schedules in that surface's root are committed before it returns. Falls back to a
   * plain call while that root is rendering, before its root exists, or after it is gone. Exceptions from `fn`
   * propagate.
   */
  flushSurface<T>(surfaceId: string, fn: () => T): T
  /**
   * How many {@linkcode SurfaceHandlers.flushSurface} calls found a root handle without `flushSync` and ran `fn` without
   * a flush. Stays 0 when the renderer's root handle has the member; a check on a device can read it.
   */
  flushUnavailableCount(): number
}

/**
 * Calls `onFirstCommit` from a layout effect on the first commit of its root only.
 * Works whether that commit happens inside `renderRoot` or in a later task.
 */
export function FirstCommitProbe(props: { onFirstCommit: () => void; children?: ReactNode }): ReactNode {
  const { onFirstCommit } = props
  useLayoutEffect(() => {
    onFirstCommit()
  }, [])
  return props.children
}

interface Surface {
  /** `failed` and `closed` only while the entry is being removed. */
  state: SurfaceJsState | 'failed' | 'closed'
  name: string
  handle: SurfaceRootHandle | undefined
}

function describe(error: unknown): { message: string; stack: string | undefined } {
  const message = String((error as { message?: unknown } | null | undefined)?.message ?? error)
  const stack = error instanceof Error && typeof error.stack === 'string' ? error.stack : undefined
  return { message, stack }
}

/**
 * Creates the mount, update and unmount handlers native calls for each surface.
 * They never throw back into native.
 */
export function createSurfaceHandlers<Controller>(dependencies: SurfaceHandlerDependencies<Controller>): SurfaceHandlers<Controller> {
  const { registry, renderRoot, rootOptions } = dependencies
  const warn = dependencies.warn ?? ((message: string) => console.warn(message))
  const surfaces = new Map<string, Surface>()
  /** Calls to `flushSurface` that found a handle without `flushSync`. */
  let flushUnavailable = 0

  function safely(action: () => void): void {
    try {
      action()
    } catch (error) {
      warn(`nitro-ui-brownfield: ${describe(error).message}`)
    }
  }

  function report(surfaceId: string, cause: SurfaceFailureCause, error: unknown): void {
    const { message, stack } = describe(error)
    safely(() => dependencies.reportFailed({ surfaceId, cause, message, stack }))
  }

  /** Moves a surface to `failed`, deletes its entry, reports the failure and unmounts its root if it exists. */
  function fail(surfaceId: string, surface: Surface, cause: SurfaceFailureCause, error: unknown): void {
    surface.state = 'failed'
    const removed = surfaces.get(surfaceId) === surface
    if (removed) surfaces.delete(surfaceId)
    report(surfaceId, cause, error)
    unmountRoot(surface)
    if (removed) removedFromMap(surfaceId)
  }

  function removedFromMap(surfaceId: string): void {
    const onSurfaceRemoved = dependencies.onSurfaceRemoved
    if (onSurfaceRemoved !== undefined) safely(() => onSurfaceRemoved(surfaceId))
  }

  function unmountRoot(surface: Surface): void {
    const handle = surface.handle
    surface.handle = undefined
    if (handle === undefined) return
    safely(() => handle.unmount())
  }

  function buildElement(surfaceId: string, surface: Surface, Component: SurfaceComponent, props: SurfaceProps): ReactElement {
    const onFirstCommit = () => {
      if (surfaces.get(surfaceId) !== surface || surface.state !== 'mounting') return
      surface.state = 'live'
      safely(() => dependencies.reportReady(surfaceId))
    }
    const content = createElement(Component, props)
    const probe = createElement(FirstCommitProbe, { onFirstCommit }, content)
    return createElement(SurfaceContext.Provider, { value: { id: surfaceId, name: surface.name } }, probe)
  }

  return {
    mount(request, controller) {
      try {
        const { surfaceId, name } = request
        const previous = surfaces.get(surfaceId)
        if (previous !== undefined) {
          warn(`Surface ${surfaceId} is ${previous.state}; the mount request is ignored.`)
          return
        }
        let props: SurfaceProps
        try {
          props = parseSurfaceProps(request.propsJson)
        } catch (error) {
          report(surfaceId, 'render-exception', error)
          return
        }
        const Component = registry.get(name)
        if (Component === undefined) {
          report(surfaceId, 'surface-not-registered', new Error(`No surface is registered with the name "${name}".`))
          return
        }
        const surface: Surface = { state: 'mounting', name, handle: undefined }
        surfaces.set(surfaceId, surface)
        const onUncaughtError = (error: unknown) => {
          if (surfaces.get(surfaceId) !== surface) return
          fail(surfaceId, surface, 'render-exception', error)
        }
        const element = buildElement(surfaceId, surface, Component, props)
        const options: SurfaceRootOptions = { ...rootOptions, identifierPrefix: `bf-${surfaceId}-`, onUncaughtError }
        let handle: SurfaceRootHandle
        try {
          handle = renderRoot(element, controller, options)
        } catch (error) {
          if (surfaces.get(surfaceId) === surface) fail(surfaceId, surface, 'render-exception', error)
          return
        }
        surface.handle = handle
        // The root failed or was closed while renderRoot was running: remove what it created.
        if (surface.state === 'failed' || surface.state === 'closed') unmountRoot(surface)
      } catch (error) {
        warn(`nitro-ui-brownfield: mount failed unexpectedly: ${describe(error).message}`)
      }
    },

    update(surfaceId, propsJson) {
      safely(() => {
        const surface = surfaces.get(surfaceId)
        if (surface === undefined || surface.handle === undefined) {
          warn(`Surface ${surfaceId} is not mounted; the props update is ignored.`)
          return
        }
        let props: SurfaceProps
        try {
          props = parseSurfaceProps(propsJson)
        } catch (error) {
          warn(`Surface ${surfaceId} received invalid props; the update is ignored: ${describe(error).message}`)
          return
        }
        const Component = registry.get(surface.name)
        if (Component === undefined) {
          warn(`Surface "${surface.name}" is no longer registered; the props update is ignored.`)
          return
        }
        surface.handle.render(buildElement(surfaceId, surface, Component, props))
      })
    },

    unmount(surfaceId) {
      safely(() => {
        const surface = surfaces.get(surfaceId)
        if (surface === undefined) return
        surface.state = 'closed'
        surfaces.delete(surfaceId)
        unmountRoot(surface)
        removedFromMap(surfaceId)
      })
    },

    stateOf(surfaceId) {
      const state = surfaces.get(surfaceId)?.state
      return state === 'mounting' || state === 'live' ? state : undefined
    },

    flushSurface(surfaceId, fn) {
      const handle = surfaces.get(surfaceId)?.handle
      if (handle === undefined) return fn()
      if (handle.flushSync === undefined) {
        flushUnavailable += 1
        return fn()
      }
      return handle.flushSync(fn)
    },

    flushUnavailableCount() {
      return flushUnavailable
    },
  }
}
