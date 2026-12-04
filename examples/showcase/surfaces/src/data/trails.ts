import { useSyncExternalStore } from 'react'
import { ImageLoader, type Image } from 'nitro-ui-renderer/hybrids'
import dataSet from '../../../shared/trails.json'

/** One row of the Trails data set. The JSON in shared/ is the single copy both sides read. */
export interface Trail {
  id: number
  name: string
  region: string
  distanceKm: number
  ascentM: number
  difficulty: 'Easy' | 'Moderate' | 'Hard'
  /** Native resource name of the photo: the host apps ship the PNGs (iOS main bundle, Android drawable). */
  image: string
}

export type Units = 'km' | 'mi'

export const trails: readonly Trail[] = dataSet.trails as Trail[]

export function trailById(id: number): Trail | undefined {
  return trails.find((trail) => trail.id === id)
}

const thousands = (value: number): string => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

export function formatDistance(trail: Trail, units: Units): string {
  return units === 'mi' ? `${(trail.distanceKm * 0.621371).toFixed(1)} mi` : `${trail.distanceKm.toFixed(1)} km`
}

export function formatAscent(trail: Trail, units: Units): string {
  return units === 'mi' ? `${thousands(Math.round((trail.ascentM * 3.28084) / 10) * 10)} ft` : `${thousands(trail.ascentM)} m`
}

/** "region · distance · ascent", the second line of a trail cell. */
export function subtitle(trail: Trail, units: Units): string {
  return `${trail.region} · ${formatDistance(trail, units)} · ${formatAscent(trail, units)}`
}

/** The subtitle of the compact cell (half-width columns): distance and ascent, no region. */
export function compactSubtitle(trail: Trail, units: Units): string {
  return `${formatDistance(trail, units)} · ${formatAscent(trail, units)}`
}

// Image loaders are created once per trail and shared, so every Image showing the same trail reuses one load.
const loaders = new Map<string, ImageLoader>()

function loaderFor(resourceName: string): ImageLoader {
  let loader = loaders.get(resourceName)
  if (loader === undefined) {
    loader = new ImageLoader(async () => ({ resourceName }))
    loaders.set(resourceName, loader)
  }
  return loader
}

// Each photo is decoded once with loadImage() and the decoded Image is passed to the views. A view sets a decoded
// Image in the same update as the row's text; a loader hands even a cached image over a run-loop turn later on iOS,
// so fast-scrolled rows showed an empty tile first. The native list also decodes each photo once and sets it
// synchronously, so this keeps the comparison like for like.
const decoded = new Map<string, Image>()
const listeners = new Set<() => void>()
let decodedCount = 0
let decoding = false

function decodeAll(): void {
  if (decoding) return
  decoding = true
  for (const resourceName of new Set(trails.map((trail) => trail.image))) {
    loaderFor(resourceName)
      .loadImage()
      .then((image) => {
        decoded.set(resourceName, image)
        decodedCount += 1
        for (const listener of listeners) listener()
      })
      .catch(() => {
        // The view keeps the loader for this photo, which retries on its own.
      })
  }
}

function subscribe(listener: () => void): () => void {
  decodeAll()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Re-renders the caller when another photo finishes decoding, so its views switch from the loader to the Image. */
export function useDecodedTrailImages(): number {
  return useSyncExternalStore(subscribe, () => decodedCount)
}

/**
 * The trail's photo, loaded by native resource name (no bundler asset: iOS packaging refuses those): the decoded
 * Image once it is ready, the shared loader until then.
 */
export function trailImage(trail: Trail): Image | ImageLoader {
  decodeAll()
  return decoded.get(trail.image) ?? loaderFor(trail.image)
}
