/**
 * The production ports: the base's internal API (`nitro-ui-brownfield/internal`) bound to the runtime
 * at module evaluation. The only file of the runtime that imports the base. The package entry (`src/main.ts`) imports
 * it before anything else, so an app that imports the library is bound before any of its code can call it.
 *
 * The runtime modules themselves (`binding.ts` and the rest) never import the base, so their unit tests bind fakes.
 */
import {
  flushSurface,
  isSurfaceActive,
  subscribeRuntimeWillDestroy,
  subscribeSurfaceActivity,
  useSurfaceId,
} from 'nitro-ui-brownfield/internal'
import { bindRuntime } from './binding'
import type { RuntimePorts } from './ports'

/** The base's internal API as the runtime's four ports (the shapes match one to one). */
export const BASE_PORTS: RuntimePorts = {
  identity: { useSurfaceId },
  activity: { isSurfaceActive, subscribeSurfaceActivity },
  flush: { flushSurface },
  lifecycle: { subscribeRuntimeWillDestroy },
}

bindRuntime(BASE_PORTS)
