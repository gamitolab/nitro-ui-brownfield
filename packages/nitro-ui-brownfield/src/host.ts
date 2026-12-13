import 'nitro-ui-runtime'
import { renderRoot, type ViewController } from 'nitro-ui-renderer'
import { createSurfaceHandlers } from './handlers'
import { createSurfaceRegistry } from './registry'
import { createRuntimeLifecycle } from './runtimeLifecycle'
import { createSurfaceActivity } from './surfaceActivity'
import { SurfaceRegistry } from './specs/SurfaceRegistry.nitro'

/** The one registry, handlers, activity mirror and lifecycle of this JavaScript runtime. */
export const registry = createSurfaceRegistry()

const activity = createSurfaceActivity({ isMounted: (surfaceId) => handlers.stateOf(surfaceId) !== undefined })
const lifecycle = createRuntimeLifecycle()

const handlers = createSurfaceHandlers<ViewController>({
  registry,
  renderRoot,
  // Commit the first render inside the mount call: native views exist and are laid out when mount returns.
  rootOptions: { syncFirstRender: true },
  reportReady: (surfaceId) => SurfaceRegistry.reportReady(surfaceId),
  reportFailed: (report) => SurfaceRegistry.reportFailed(report),
  onSurfaceRemoved: (surfaceId) => activity.forget(surfaceId),
})

SurfaceRegistry.installHandlers(
  (request, controller) => handlers.mount(request, controller),
  (surfaceId, propsJson) => handlers.update(surfaceId, propsJson),
  (surfaceId) => handlers.unmount(surfaceId),
)
SurfaceRegistry.installObservers(
  (surfaceId, isActive) => activity.report(surfaceId, isActive),
  () => lifecycle.runtimeWillDestroy(),
)

export function flushSurface<T>(surfaceId: string, fn: () => T): T {
  return handlers.flushSurface(surfaceId, fn)
}
/** Calls to {@linkcode flushSurface} that ran without a flush because the root handle has none. */
export function flushUnavailableCount(): number {
  return handlers.flushUnavailableCount()
}
export const isSurfaceActive = activity.isSurfaceActive
export const subscribeSurfaceActivity = activity.subscribeSurfaceActivity
export const subscribeRuntimeWillDestroy = lifecycle.subscribeRuntimeWillDestroy
