/**
 * For libraries built on nitro-ui-brownfield (for example nitro-ui-brownfield-contract). Not app API: names and
 * shapes may change between versions without notice.
 */
export {
  flushSurface,
  flushUnavailableCount,
  isSurfaceActive,
  subscribeRuntimeWillDestroy,
  subscribeSurfaceActivity,
} from './host'
export { useSurfaceId } from './SurfaceContext'
