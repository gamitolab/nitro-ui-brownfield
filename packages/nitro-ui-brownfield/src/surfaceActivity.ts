/**
 * Surface activity as JavaScript sees it: a mirror of what native reports for each mounted surface (active
 * from `didAppear` to `willDisappear` on iOS, RESUMED and not hidden on Android).
 *
 * Native sends a surface's activity right after the surface mounts and after each change while it stays mounted.
 * The mirror keeps entries only for mounted surfaces and forgets one when its root goes away, so a surface that
 * mounts again with the same id (retry, restart) starts from what native sends at that mount, never from a stale
 * entry.
 *
 * Not public API: libraries reach it through `nitro-ui-brownfield/internal`.
 */
export interface SurfaceActivityMirror {
  /** True when the surface is active, or when native has not reported it (an unknown or unmounted surface). */
  isSurfaceActive(surfaceId: string): boolean
  /**
   * Calls `listener` after each change of that surface's activity, in report order. Returns a function that stops
   * it; calling that function twice is harmless.
   */
  subscribeSurfaceActivity(surfaceId: string, listener: (isActive: boolean) => void): () => void
  /** Native's report. Ignored for a surface that is not mounted. Listeners run only when the value changes. */
  report(surfaceId: string, isActive: boolean): void
  /** The surface's root went away (unmount or failure): drops its entry and its listeners, without calling them. */
  forget(surfaceId: string): void
}

export interface SurfaceActivityDependencies {
  /** True while the surface's root exists (`mounting` or `live` on the JavaScript side). */
  isMounted(surfaceId: string): boolean
  warn?: (message: string) => void
}

export function createSurfaceActivity(dependencies: SurfaceActivityDependencies): SurfaceActivityMirror {
  const warn = dependencies.warn ?? ((message: string) => console.warn(message))
  const active = new Map<string, boolean>()
  const listeners = new Map<string, Set<(isActive: boolean) => void>>()

  return {
    isSurfaceActive(surfaceId) {
      return active.get(surfaceId) ?? true
    },

    subscribeSurfaceActivity(surfaceId, listener) {
      let set = listeners.get(surfaceId)
      if (set === undefined) {
        set = new Set()
        listeners.set(surfaceId, set)
      }
      // A wrapper per subscription, so the same function subscribed twice is two subscriptions.
      const entry = (isActive: boolean) => listener(isActive)
      set.add(entry)
      return () => {
        const current = listeners.get(surfaceId)
        if (current === undefined) return
        current.delete(entry)
        if (current.size === 0) listeners.delete(surfaceId)
      }
    },

    report(surfaceId, isActive) {
      if (!dependencies.isMounted(surfaceId)) return
      const previous = active.get(surfaceId) ?? true
      active.set(surfaceId, isActive)
      if (previous === isActive) return
      const set = listeners.get(surfaceId)
      if (set === undefined) return
      for (const listener of [...set]) {
        try {
          listener(isActive)
        } catch (error) {
          warn(`nitro-ui-brownfield: a surface activity listener threw: ${String((error as { message?: unknown })?.message ?? error)}`)
        }
      }
    },

    forget(surfaceId) {
      active.delete(surfaceId)
      listeners.delete(surfaceId)
    },
  }
}
