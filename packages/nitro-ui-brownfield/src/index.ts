import 'nitro-ui-runtime'
import type { ComponentType } from 'react'
import { renderRoot, type ViewController } from 'nitro-ui-renderer'
import { createSurfaceHandlers } from './handlers'
import { createSurfaceRegistry, type JsonProps, type SurfaceComponent } from './registry'
import { SurfaceRegistry } from './specs/SurfaceRegistry.nitro'

export { setAppScope } from './appScope'
export {
  MAX_PROPS_BYTES,
  parseSurfaceDescriptor,
  parseSurfaceProps,
  serializeSurfaceDescriptor,
  SURFACE_ID_PATTERN,
  SurfaceDescriptorError,
  validateSurfaceDescriptor,
  validateSurfaceProps,
  type JsonValue,
  type SurfaceDescriptor,
  type SurfaceProps,
} from './descriptor'
export type { SurfaceFailureCause } from './handlers'
export { SURFACE_NAME_PATTERN, type JsonCompatible, type JsonProps } from './registry'
export { useSurface, type SurfaceIdentity } from './SurfaceContext'

const registry = createSurfaceRegistry()

/**
 * Registers the component rendered when native opens a surface called `name`.
 * Call it at module top level so the name exists once bundle evaluation ends.
 * Registering a name again replaces the component and warns.
 * @throws TypeError if `name` does not match {@linkcode SURFACE_NAME_PATTERN}.
 * The props type is the surface's contract: `nuib package` reads it (from the type argument, or else from the
 * component's props) and generates the native factories from it.
 * @example
 * export interface PointsHistoryProps { userId: string; filter?: 'lastMonth' | 'all' }
 * registerSurface<PointsHistoryProps>('PointsHistory', PointsHistory)
 */
export function registerSurface<P extends JsonProps<P>>(name: string, Component: ComponentType<P>): void {
  registry.register(name, Component as SurfaceComponent)
}

const handlers = createSurfaceHandlers<ViewController>({
  registry,
  renderRoot,
  // Commit the first render inside the mount call: native views exist and are laid out when mount returns.
  rootOptions: { syncFirstRender: true },
  reportReady: (surfaceId) => SurfaceRegistry.reportReady(surfaceId),
  reportFailed: (report) => SurfaceRegistry.reportFailed(report),
})

SurfaceRegistry.installHandlers(
  (request, controller) => handlers.mount(request, controller),
  (surfaceId, propsJson) => handlers.update(surfaceId, propsJson),
  (surfaceId) => handlers.unmount(surfaceId),
)
