import type { Manifest } from '../manifest'

/**
 * The size report of a publication: weight per layer and per architecture, and the difference from the previous
 * version, so a jump in size shows in the pull request, not in the store.
 *
 * Built from the manifest only, so it costs nothing and reads sizes as packaged (stripped binaries). Per iOS slice and
 * Android ABI, four layers:
 *
 * - content: the app bytecode (`main.hbc`, `assets/main.js` on Android).
 * - framework: code and data of the React framework compiled to C (its object without debug info, before linking).
 * - facade: iOS, code and data of the facade's objects plus its `.swiftinterface`; Android, the generated facade's
 *   classes in classes.jar. Shared by every ABI on Android.
 * - engine: what is left of the native binaries: the stripped binary (iOS) or the runtime library and the prebuilt
 *   libraries (Android) minus framework and facade. Hermes, JSI, Nitro, the renderer, the library's core.
 *
 * Framework and facade are measured before linking, so dead stripping can make their linked share a little smaller and
 * the engine a little larger; the total is exact. Every layer is known: manifest format 6 always records the layer
 * sizes, and `parseManifest` refuses a manifest without them.
 */
export const SIZE_REPORT_SCHEMA = 'nuib.size-report/1'

export const LAYERS = ['engine', 'framework', 'facade', 'content'] as const
export type Layer = (typeof LAYERS)[number]
export type LayerSizes = Record<Layer, number> & { total: number }

export interface SizeUnit {
  platform: 'ios' | 'android'
  /** Slice directory (`ios-arm64`) or ABI. */
  unit: string
  sizes: LayerSizes
  previous: LayerSizes | null
  /** current − previous per layer and in total; null without a previous size for this unit. */
  delta: LayerSizes | null
}

export interface SizeReport {
  schema: typeof SIZE_REPORT_SCHEMA
  artifact: { name: string; version: string }
  previous: { version: string } | null
  units: SizeUnit[]
  /** Android only: the AAR file as published (compressed), and its difference. */
  aar: { size: number; previous: number | null; delta: number | null } | null
  notes: string[]
}

type Units = Record<string, LayerSizes>

function iosUnits(manifest: Manifest): Units {
  const units: Units = {}
  for (const [name, slice] of Object.entries(manifest.platforms.ios?.slices ?? {})) {
    const total = slice.binary + slice.bytecode + slice.interface
    units[name] = {
      engine: Math.max(0, slice.binary - slice.frameworkCode - slice.facadeCode),
      framework: slice.frameworkCode,
      facade: slice.facadeCode + slice.interface,
      content: slice.bytecode,
      total,
    }
  }
  return units
}

function androidUnits(manifest: Manifest): Units {
  const units: Units = {}
  const android = manifest.platforms.android
  for (const [abi, sizes] of Object.entries(android?.abis ?? {})) {
    const facade = android!.facadeClasses
    const total = sizes.runtimeLibrary + sizes.libraries + sizes.bytecode + facade
    units[abi] = {
      engine: Math.max(0, sizes.runtimeLibrary - sizes.frameworkCode + sizes.libraries),
      framework: sizes.frameworkCode,
      facade,
      content: sizes.bytecode,
      total,
    }
  }
  return units
}

function difference(current: LayerSizes, previous: LayerSizes): LayerSizes {
  const delta = { total: current.total - previous.total } as LayerSizes
  for (const layer of LAYERS) delta[layer] = current[layer] - previous[layer]
  return delta
}

export function sizeReport(current: Manifest, previous?: Manifest): SizeReport {
  const report: SizeReport = {
    schema: SIZE_REPORT_SCHEMA,
    artifact: { name: current.artifact.name, version: current.artifact.version },
    previous: previous === undefined ? null : { version: previous.artifact.version },
    units: [],
    aar: null,
    notes: [],
  }
  if (previous === undefined) report.notes.push('no previous published version: sizes only, no difference')
  for (const platform of ['ios', 'android'] as const) {
    const now = platform === 'ios' ? iosUnits(current) : androidUnits(current)
    const before = previous === undefined ? {} : platform === 'ios' ? iosUnits(previous) : androidUnits(previous)
    for (const unit of Object.keys(now).sort()) {
      const sizes = now[unit]!
      const old = before[unit] ?? null
      report.units.push({ platform, unit, sizes, previous: old, delta: old === null ? null : difference(sizes, old) })
    }
    if (previous !== undefined && Object.keys(before).length > 0) {
      for (const unit of Object.keys(before).filter((name) => !(name in now))) report.notes.push(`${platform} ${unit}: in the previous version, not in this one`)
    }
  }
  const aar = current.platforms.android?.aar
  if (aar !== undefined) {
    const old = previous?.platforms.android?.aar ?? null
    report.aar = { size: aar, previous: old, delta: old === null ? null : aar - old }
  }
  return report
}

export function formatBytes(bytes: number): string {
  const sign = bytes < 0 ? '-' : ''
  const value = Math.abs(bytes)
  if (value >= 1024 * 1024) return `${sign}${(value / 1024 / 1024).toFixed(2)} MB`
  if (value >= 1024) return `${sign}${(value / 1024).toFixed(1)} KB`
  return `${sign}${value} B`
}

const signed = (bytes: number) => (bytes === 0 ? '0' : `${bytes > 0 ? '+' : ''}${formatBytes(bytes)}`)

export function formatSizeReport(report: SizeReport): string {
  const lines = [
    `Size report: ${report.artifact.name} ${report.artifact.version}, as packaged (stripped)${report.previous === null ? '' : `, against ${report.previous.version}`}`,
    '',
  ]
  const columns = ['platform', 'unit', ...LAYERS, 'total']
  const rows: string[][] = [columns]
  for (const unit of report.units) {
    rows.push([unit.platform, unit.unit, ...LAYERS.map((layer) => formatBytes(unit.sizes[layer])), formatBytes(unit.sizes.total)])
    if (unit.delta !== null) rows.push(['', '  Δ', ...LAYERS.map((layer) => signed(unit.delta![layer])), signed(unit.delta.total)])
  }
  const widths = columns.map((_, index) => Math.max(...rows.map((row) => row[index]!.length)))
  for (const row of rows) lines.push(row.map((cell, index) => cell.padEnd(widths[index]!)).join('  ').trimEnd())
  if (report.aar !== null) lines.push('', `android AAR file: ${formatBytes(report.aar.size)}${report.aar.delta === null ? '' : ` (${signed(report.aar.delta)})`}`)
  lines.push('', 'framework and facade are measured before linking; engine is the rest of the native binaries; total is exact.')
  if (report.units.some((unit) => unit.platform === 'android')) lines.push('Android: facade (classes) and content (bytecode) are shared by every ABI.')
  for (const note of report.notes) lines.push(`note: ${note}`)
  return lines.join('\n')
}
