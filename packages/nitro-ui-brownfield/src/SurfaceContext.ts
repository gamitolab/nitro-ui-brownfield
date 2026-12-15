import { createContext, useContext } from 'react'

/** Identity of a surface. */
export interface SurfaceIdentity {
  readonly id: string
  readonly name: string
}

/** Provided at the root of every surface. */
export const SurfaceContext = createContext<SurfaceIdentity | undefined>(undefined)

/**
 * Identity of the surface that renders the calling component.
 * @throws Error when called outside a surface.
 */
export function useSurface(): SurfaceIdentity {
  const surface = useContext(SurfaceContext)
  if (surface === undefined) throw new Error('useSurface must be called inside a surface registered with registerSurface.')
  return surface
}

/**
 * Id of the surface that renders the calling component, or `undefined` outside a surface. Never throws. For libraries
 * built on this package (exported from `nitro-ui-brownfield/internal` only); apps use {@linkcode useSurface}.
 */
export function useSurfaceId(): string | undefined {
  return useContext(SurfaceContext)?.id
}
