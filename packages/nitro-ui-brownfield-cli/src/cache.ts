import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/** One line of the per-layer report: which layer, its key, and whether it came from the cache. */
export interface LayerReport {
  platform: string
  layer: 'engine' | 'facade' | 'framework' | 'content'
  /** Slice or ABI; empty for the content layer, which is per platform. */
  target: string
  key: string
  hit: boolean
  seconds?: number
  /** Compile steps that ran for this layer (from the build log or the object files rebuilt). */
  steps?: string
}

export async function readJson<T>(path: string): Promise<T | undefined> {
  if (!existsSync(path)) return undefined
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch {
    return undefined
  }
}

export async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`)
}

export function formatReport(report: LayerReport): string {
  const target = report.target === '' ? '' : ` ${report.target}`
  const time = report.seconds === undefined ? '' : ` ${report.seconds.toFixed(1)}s`
  const steps = report.steps === undefined ? '' : ` (${report.steps})`
  const key = report.layer === 'content' ? 'rebuilt every run' : `key ${report.key.slice(0, 16)}`
  return `${report.platform}${target} ${report.layer}: ${report.hit ? 'HIT ' : 'MISS'} ${key}${time}${steps}`
}

/** A `.nuib` directory ignores itself, so caches and outputs never reach git. */
export async function ignoreItself(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true })
  const file = `${directory}/.gitignore`
  if (!existsSync(file)) await writeFile(file, '# Written by nuib: caches and build outputs, never committed.\n*\n')
}
