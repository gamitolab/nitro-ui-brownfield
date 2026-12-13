/**
 * The runtime lifecycle as JavaScript sees it. Native calls `runtimeWillDestroy` synchronously, while JavaScript is
 * still alive, right before it drops the surface handlers and destroys the runtime (a restart, a later `configure`,
 * a development reload, or a boot that failed after the runtime was created). A new runtime evaluates the bundle
 * again and starts with a new instance of this module, so "ready again" needs no JavaScript signal.
 *
 * Not public API: libraries reach it through `nitro-ui-brownfield/internal`.
 */
export interface RuntimeLifecycle {
  /**
   * `listener` runs once when the runtime is about to be destroyed. Returns a function that stops it; calling that
   * function twice is harmless. A listener added after the runtime was told is never called.
   */
  subscribeRuntimeWillDestroy(listener: () => void): () => void
  /** Native's report. Runs every listener once, in subscription order, then forgets them. Later calls do nothing. */
  runtimeWillDestroy(): void
}

export function createRuntimeLifecycle(dependencies: { warn?: (message: string) => void } = {}): RuntimeLifecycle {
  const warn = dependencies.warn ?? ((message: string) => console.warn(message))
  const listeners = new Set<() => void>()
  let told = false

  return {
    subscribeRuntimeWillDestroy(listener) {
      if (told) return () => {}
      // A wrapper per subscription, so the same function subscribed twice is two subscriptions.
      const entry = () => listener()
      listeners.add(entry)
      return () => {
        listeners.delete(entry)
      }
    },

    runtimeWillDestroy() {
      if (told) return
      told = true
      const all = [...listeners]
      listeners.clear()
      for (const listener of all) {
        try {
          listener()
        } catch (error) {
          warn(`nitro-ui-brownfield: a runtime lifecycle listener threw: ${String((error as { message?: unknown })?.message ?? error)}`)
        }
      }
    },
  }
}
