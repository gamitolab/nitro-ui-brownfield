import type { Manifest } from '../manifest'

/**
 * Size comparison of `nuib check`: the manifest's sizes against the last published version.
 * It reads sizes from a packaged manifest (`nuib package`) and never builds: without one, size is not checked.
 *
 * Every layer of every iOS slice and Android ABI is listed. The threshold applies to the figures that ship:
 * the iOS slice `binary`, the Android `aar`, and each ABI's `runtimeLibrary`. The other layers (framework object,
 * bytecode, interface, libraries) are inputs already inside those and are shown for diagnosis only.
 */
export type Threshold = { bytes: number } | { percent: number }

export function parseThreshold(text: string): Threshold {
  const match = /^(\d+(?:\.\d+)?)(%|B|KB|MB)?$/i.exec(text.trim())
  if (match === null) throw new Error(`--max-size-increase takes bytes, KB, MB (1024-based) or a percentage, such as 500KB or 5%; got "${text}"`)
  const value = Number(match[1])
  const unit = (match[2] ?? 'B').toUpperCase()
  if (unit === '%') return { percent: value }
  return { bytes: Math.round(value * (unit === 'MB' ? 1024 * 1024 : unit === 'KB' ? 1024 : 1)) }
}

export interface SizeEntry {
  platform: 'ios' | 'android'
  /** Slice (`ios-arm64`), ABI (`arm64-v8a`) or `aar`. */
  unit: string
  layer: string
  previous?: number
  current?: number
  delta?: number
  percent?: number
  change: 'same' | 'grew' | 'shrank' | 'added' | 'removed'
  /** A figure the threshold applies to. */
  shipped: boolean
  exceeds?: boolean
}

export interface SizeCheck {
  status: 'ok' | 'failed' | 'skipped'
  threshold?: Threshold
  entries: SizeEntry[]
  notes: string[]
}

const SHIPPED = new Set(['ios:binary', 'android:aar', 'android:runtimeLibrary'])

function entry(platform: SizeEntry['platform'], unit: string, layer: string, previous: number | undefined, current: number | undefined): SizeEntry {
  const shipped = SHIPPED.has(`${platform}:${layer}`)
  if (previous === undefined) return { platform, unit, layer, previous, current, change: 'added', shipped }
  if (current === undefined) return { platform, unit, layer, previous, current, change: 'removed', shipped }
  const delta = current - previous
  const percent = previous === 0 ? undefined : Math.round((delta / previous) * 10000) / 100
  return { platform, unit, layer, previous, current, delta, percent, change: delta === 0 ? 'same' : delta > 0 ? 'grew' : 'shrank', shipped }
}

function units(previous: Record<string, Record<string, number>>, current: Record<string, Record<string, number>>, platform: SizeEntry['platform']): SizeEntry[] {
  const entries: SizeEntry[] = []
  const names = [...new Set([...Object.keys(previous), ...Object.keys(current)])].sort()
  for (const name of names) {
    const layers = [...new Set([...Object.keys(previous[name] ?? {}), ...Object.keys(current[name] ?? {})])]
    for (const layer of layers) entries.push(entry(platform, name, layer, previous[name]?.[layer], current[name]?.[layer]))
  }
  return entries
}

/**
 * `freshContractHash` is the hash of the contract read from the sources now: a packaged manifest with another
 * hash was packaged from older sources (stale), which is said, but its sizes are still compared.
 */
export function compareSizes(previous: Manifest, current: Manifest | undefined, freshContractHash: string, threshold?: Threshold): SizeCheck {
  const result: SizeCheck = { status: 'ok', threshold, entries: [], notes: [] }
  if (current === undefined) {
    result.status = 'skipped'
    result.notes.push('size not checked: no packaged manifest (run nuib package first, or pass --manifest); nuib check never builds')
    return result
  }
  if (current.artifact.name !== previous.artifact.name) {
    result.status = 'skipped'
    result.notes.push(`size not compared: the packaged manifest is for ${current.artifact.name}, the previous one for ${previous.artifact.name}`)
    return result
  }
  const variants = [previous.artifact.variant, current.artifact.variant]
  if (variants[0] !== variants[1]) {
    result.status = 'skipped'
    result.notes.push(`size not compared: the packaged manifest is the ${variants[1]} variant, the previous one the ${variants[0]} variant`)
    return result
  }
  if (current.hashes.contract !== freshContractHash) {
    result.notes.push('the packaged manifest is stale: its contract differs from the sources; sizes are those of the last nuib package')
  }
  const platforms = [
    ['ios', previous.platforms.ios?.slices, current.platforms.ios?.slices],
    ['android', previous.platforms.android?.abis, current.platforms.android?.abis],
  ] as const
  for (const [platform, before, after] of platforms) {
    if (before === undefined && after === undefined) continue
    if (before === undefined || after === undefined) {
      result.notes.push(`${platform}: the ${before === undefined ? 'previous' : 'packaged'} manifest has no sizes for this platform; not compared`)
      continue
    }
    if (platform === 'android') result.entries.push(entry('android', 'aar', 'aar', previous.platforms.android?.aar, current.platforms.android?.aar))
    result.entries.push(...units(before, after, platform))
  }
  if (threshold !== undefined) {
    for (const item of result.entries) {
      if (!item.shipped || item.delta === undefined || item.delta <= 0) continue
      item.exceeds = 'bytes' in threshold ? item.delta > threshold.bytes : item.percent !== undefined && item.percent > threshold.percent
      if (item.exceeds) result.status = 'failed'
    }
  }
  return result
}
