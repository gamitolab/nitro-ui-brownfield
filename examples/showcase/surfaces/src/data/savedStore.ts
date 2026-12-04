import { useSyncExternalStore } from 'react'

/**
 * The saved trails, one store in the JavaScript runtime. Every surface runs in that one runtime, so `TrailCard` and
 * `TrailSaved` read and write the same store even when the host shows them as two separate surfaces. Trail 1 starts
 * saved.
 */
let saved: ReadonlySet<number> = new Set([1])
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function toggleSaved(trailId: number): void {
  const next = new Set(saved)
  if (next.has(trailId)) next.delete(trailId)
  else next.add(trailId)
  saved = next
  for (const listener of listeners) listener()
}

export function useSaved(): ReadonlySet<number> {
  return useSyncExternalStore(subscribe, () => saved)
}
