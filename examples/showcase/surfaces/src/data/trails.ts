import { ImageLoader } from 'nitro-ui-renderer/hybrids'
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

/** The trail's photo, loaded by native resource name (no bundler asset: iOS packaging refuses those). */
export function trailImage(trail: Trail): ImageLoader {
  let loader = loaders.get(trail.image)
  if (loader === undefined) {
    const resourceName = trail.image
    loader = new ImageLoader(async () => ({ resourceName }))
    loaders.set(trail.image, loader)
  }
  return loader
}
