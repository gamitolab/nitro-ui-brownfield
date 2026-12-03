import type { ContractProblem } from '../contract-reader'
import type { Change, ChangeKind, Impact } from './diff'
import type { SizeEntry, Threshold } from './size'
import type { TypeError } from './types'
import type { Bump, Level } from './version'

/**
 * The result of `nuib check`: printed as a report for a terminal, or as JSON (schema `nuib.check/1`) for CI.
 * Every key is always present (null or an empty list when it does not apply), in this order.
 */
export const CHECK_SCHEMA = 'nuib.check/1'

/** Exit codes: 0 ok, 1 usage or configuration error (cli.ts), otherwise the sum of the failing classes. */
export const EXIT = { ok: 0, types: 4, contract: 8, version: 16, size: 32 } as const

export type Failure = 'types' | 'contract' | 'version' | 'size'

export interface ReportChange {
  kind: ChangeKind
  impact: Impact
  surface: string | null
  path: string | null
  detail: string
  source: 'map' | 'decision'
}

type Nullable<T> = { [K in keyof Required<T>]: undefined extends T[K] ? Exclude<T[K], undefined> | null : T[K] }

export type ReportTypeError = Nullable<TypeError>
export type ReportContractProblem = Nullable<ContractProblem>
export type ReportSizeEntry = Nullable<SizeEntry>

/** Missing fields become null, in a fixed order, so CI sees the same keys on every entry. */
export function withNulls<T extends object>(value: T, keys: (keyof T)[]): Nullable<T> {
  return Object.fromEntries(keys.map((key) => [key, value[key] ?? null])) as Nullable<T>
}

export const TYPE_ERROR_KEYS: (keyof TypeError)[] = ['file', 'line', 'column', 'code', 'message']
export const CONTRACT_PROBLEM_KEYS: (keyof ContractProblem)[] = ['file', 'line', 'column', 'surface', 'property', 'message']
export const SIZE_ENTRY_KEYS: (keyof SizeEntry)[] = ['platform', 'unit', 'layer', 'previous', 'current', 'delta', 'percent', 'change', 'shipped', 'exceeds']

export interface CheckReport {
  schema: typeof CHECK_SCHEMA
  project: string
  artifact: { name: string; version: string }
  status: 'ok' | 'failed'
  exitCode: number
  failures: Failure[]
  types: { status: 'ok' | 'failed' | 'skipped'; command: string[] | null; errors: ReportTypeError[]; note: string | null }
  contract: { status: 'ok' | 'failed'; hash: string | null; surfaces: string[]; errors: ReportContractProblem[] }
  previous: { source: string; name: string; version: string; variant: string | null; schema: string } | null
  diff: { status: 'compared' | 'no-previous' | 'skipped'; level: Level | null; changes: ReportChange[]; notes: string[] }
  engine: { status: 'same' | 'changed' | 'unknown'; basis: 'engine-hash' | 'nitro-ui-version' | null; details: string[]; notice: string | null }
  version: {
    status: 'ok' | 'warning' | 'failed' | 'skipped'
    previous: string | null
    configured: string
    level: Level | null
    proposed: string | null
    actual: Bump | null
    messages: string[]
  }
  size: { status: 'ok' | 'failed' | 'skipped'; threshold: Threshold | null; entries: ReportSizeEntry[]; notes: string[] }
}

export function normalizeChange(change: Change): ReportChange {
  return { kind: change.kind, impact: change.impact, surface: change.surface ?? null, path: change.path ?? null, detail: change.detail, source: change.source }
}

export function formatBytes(bytes: number): string {
  const sign = bytes < 0 ? '-' : ''
  const value = Math.abs(bytes)
  if (value >= 1024 * 1024) return `${sign}${(value / 1024 / 1024).toFixed(2)} MB`
  if (value >= 1024) return `${sign}${(value / 1024).toFixed(1)} KB`
  return `${sign}${value} B`
}

const label = (name: string) => name.padEnd(9)

/** In 0.x the positions shift (caret convention): the minor is the breaking one, the patch covers the rest. */
function zeroPosition(previous: string | null, level: Level | null): string {
  if (previous === null || level === null || !previous.startsWith('0.')) return ''
  return level === 'major' ? ' (0.x: minor)' : ' (0.x: patch)'
}

function location(item: { file: string | null; line: number | null; column: number | null }): string {
  if (item.file === null) return ''
  return `${item.file}${item.line === null ? '' : `:${item.line}`}${item.column === null ? '' : `:${item.column}`} `
}

export function formatCheckReport(report: CheckReport): string {
  const lines: string[] = [`nuib check: ${report.artifact.name} ${report.artifact.version} (${report.project})`]
  const { types, contract, previous, diff, engine, version, size } = report

  if (types.status === 'skipped') lines.push(`${label('types')} skipped: ${types.note}`)
  else if (types.status === 'ok') lines.push(`${label('types')} ok${types.command === null ? '' : ` (tsc ${types.command.slice(1).join(' ')})`}`)
  else {
    lines.push(`${label('types')} FAILED: ${types.errors.length} error${types.errors.length === 1 ? '' : 's'}`)
    for (const error of types.errors) lines.push(`  ${location(error)}${error.code === null ? '' : `${error.code} `}${error.message.replaceAll('\n', '\n    ')}`)
  }

  if (contract.status === 'ok') lines.push(`${label('contract')} ok: ${contract.surfaces.length} surfaces (${contract.surfaces.join(', ')}), hash ${contract.hash?.slice(0, 16)}`)
  else {
    lines.push(`${label('contract')} FAILED: ${contract.errors.length} problem${contract.errors.length === 1 ? '' : 's'}`)
    for (const problem of contract.errors) {
      const where = problem.surface === null ? '' : `surface "${problem.surface}"${problem.property === null ? '' : `, property "${problem.property}"`}: `
      lines.push(`  ${location(problem)}${where}${problem.message}`)
    }
  }

  if (previous === null) lines.push(`${label('previous')} none: no previous manifest`)
  else lines.push(`${label('previous')} ${previous.name} ${previous.version} (${previous.variant ?? 'release'}, ${previous.schema}) from ${previous.source}`)

  if (diff.status === 'skipped') lines.push(`${label('diff')} skipped: ${diff.notes.join('; ')}`)
  else {
    const head = diff.status === 'no-previous' ? `${diff.notes.join('; ')} (${diff.changes.length})` : diff.changes.length === 0 ? diff.notes.join('; ') : `${diff.changes.length} change${diff.changes.length === 1 ? '' : 's'}, needs a ${diff.level} bump${zeroPosition(version.previous, diff.level)}`
    lines.push(`${label('diff')} ${head}`)
    for (const change of diff.changes) {
      const impact = change.impact === 'breaking' ? 'BREAKING' : 'additive'
      const where = change.surface === null ? '' : `${change.surface}${change.path === null ? '' : `.${change.path}`}: `
      lines.push(`  ${impact.padEnd(8)} ${change.kind.padEnd(26)} ${where}${change.detail}${change.source === 'decision' ? ' [rule: docs/check.md]' : ''}`)
    }
  }

  const engineHead = engine.status === 'unknown' ? 'not compared' : `${engine.status} (${engine.basis === 'engine-hash' ? 'engine hashes' : 'Nitro UI version'})`
  lines.push(`${label('engine')} ${engineHead}${engine.details.length > 0 ? `: ${engine.details.join('; ')}` : ''}`)
  if (engine.notice !== null) lines.push(`  notice: ${engine.notice}`)

  if (version.status === 'skipped') lines.push(`${label('version')} skipped: ${version.messages.join('; ')}`)
  else {
    const head = `${version.previous} → configured ${version.configured}, proposed ${version.proposed} (${version.level})`
    lines.push(`${label('version')} ${version.status === 'failed' ? 'FAILED' : version.status}: ${head}`)
    for (const message of version.messages) lines.push(`  ${version.status === 'failed' ? 'error' : 'warning'}: ${message}`)
  }

  if (size.status === 'skipped') lines.push(`${label('size')} skipped: ${size.notes.join('; ')}`)
  else {
    const threshold = size.threshold === null ? 'no threshold' : 'bytes' in size.threshold ? `threshold +${formatBytes(size.threshold.bytes)}` : `threshold +${size.threshold.percent}%`
    lines.push(`${label('size')} ${size.status === 'failed' ? 'FAILED' : 'ok'} (${threshold}; shipped figures marked *)`)
    for (const note of size.notes) lines.push(`  note: ${note}`)
    for (const item of size.entries) {
      const name = `${item.platform} ${item.unit} ${item.layer}${item.shipped ? '*' : ''}`.padEnd(44)
      let figures: string
      if (item.change === 'added') figures = `added, ${formatBytes(item.current!)}`
      else if (item.change === 'removed') figures = `removed, was ${formatBytes(item.previous!)}`
      else figures = `${formatBytes(item.previous!)} → ${formatBytes(item.current!)} (${item.delta! >= 0 ? '+' : ''}${formatBytes(item.delta!)}${item.percent === null ? '' : `, ${item.percent >= 0 ? '+' : ''}${item.percent}%`})`
      lines.push(`  ${name} ${figures}${item.exceeds ? '  exceeds the threshold' : ''}`)
    }
  }

  lines.push(report.status === 'ok' ? 'result    ok (exit 0)' : `result    FAILED (exit ${report.exitCode}: ${report.failures.join(', ')})`)
  return lines.join('\n')
}
