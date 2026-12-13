/**
 * The value hook. Reads a `ValueRef` through `useSyncExternalStore`, gated while the
 * calling component's surface is covered: changes reach JS with no React work, and the latest value arrives in one
 * render when the surface becomes active again. Following a provider change is native's (value relays): the
 * one listener registered here keeps firing for whoever provides.
 */
import { useRef, useSyncExternalStore } from 'react'
import { boundPorts } from './binding'
import { sameValue } from './equality'
import { ContractError } from './errors'
import { REASONS } from './names'
import type { SurfaceActivityPort } from './ports'
import type { ValueRef } from './types'

/** The current value of `ref`, `undefined` while nobody provides it. Re-renders on change, never while covered. */
export function useValue<T>(ref: ValueRef<T>): T | undefined {
  const ports = boundPorts('value')
  const surfaceId = ports.identity.useSurfaceId()
  const holder = useRef<GatedStore<T> | undefined>(undefined)
  let store = holder.current
  if (store === undefined || store.ref !== ref || store.surfaceId !== surfaceId) {
    store = gatedStore(ref, surfaceId, ports.activity)
    holder.current = store
  }
  return useSyncExternalStore(store.subscribe, store.getSnapshot)
}

interface GatedStore<T> {
  readonly ref: ValueRef<T>
  readonly surfaceId: string | undefined
  subscribe(notify: () => void): () => void
  getSnapshot(): T | undefined
}

function gatedStore<T>(ref: ValueRef<T>, surfaceId: string | undefined, activity: SurfaceActivityPort): GatedStore<T> {
  const isActive = () => surfaceId === undefined || activity.isSurfaceActive(surfaceId)
  /** Nobody provides yet is not an error here; every other failure is. */
  const read = (): T | undefined => {
    try {
      return ref.get()
    } catch (error) {
      if (error instanceof ContractError && (error.reason === REASONS.noProvider || error.reason === REASONS.notProvidedHere)) return undefined
      throw error
    }
  }
  let snapshot = read()
  let pending = false

  return {
    ref,
    surfaceId,
    getSnapshot: () => snapshot,
    subscribe(notify) {
      const offer = (value: T | undefined) => {
        if (!isActive()) {
          pending = true
          return
        }
        if (sameValue(value, snapshot)) return
        snapshot = value
        notify()
      }
      // A change between the render that read `snapshot` and this subscription is not lost.
      offer(read())
      const valueSubscription = ref.addListener((value) => offer(value))
      const stopActivity =
        surfaceId === undefined
          ? () => {}
          : activity.subscribeSurfaceActivity(surfaceId, (active) => {
              if (!active || !pending) return
              pending = false
              offer(read())
            })
      return () => {
        valueSubscription.remove()
        stopActivity()
      }
    },
  }
}
