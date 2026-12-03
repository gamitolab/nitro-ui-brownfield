import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import type { Contract } from '../contract'
import { validateProps } from './validate'

/**
 * Presets (named cases kept in the repository, such as `PointsHistory.presets.json`): a file
 * `<Surface>.presets.json` next to the surface source in the React project, which QA and design open in the viewer
 * without the development environment.
 *
 *   { "presets": [ { "name": "Last month", "props": { "userId": "42", "filter": "lastMonth" } } ] }
 *
 * The contract model carries no source locations, so a presets file is found by its name anywhere in the project
 * (dependencies, build output and the native folders excepted) and belongs to the surface its name gives.
 */
export const PRESETS_SUFFIX = '.presets.json'

export interface Preset {
  name: string
  props: Record<string, unknown>
  /** The file it came from, relative to the project. */
  file: string
}

/** A preset problem: the file (relative to the project), a JSON path inside it (`''` for the whole file) and why. */
export interface PresetProblem {
  file: string
  path: string
  reason: string
}

export interface PresetsResult {
  /** Valid presets per surface name, in file order. */
  presets: Record<string, Preset[]>
  /** Everything that was left out, and why. */
  problems: PresetProblem[]
}

const SKIPPED = new Set(['node_modules', 'ios', 'android', 'build', 'dist', 'Pods', 'DerivedData'])

/** Finds every presets file of the project, validates each preset against its surface's schema, keeps the valid ones. */
export async function readPresets(project: string, contract: Contract): Promise<PresetsResult> {
  const result: PresetsResult = { presets: {}, problems: [] }
  const surfaces = new Map(contract.surfaces.map((surface) => [surface.name, surface]))
  for (const path of await findPresetFiles(project)) {
    const file = relative(project, path)
    const problem = (at: string, reason: string) => result.problems.push({ file, path: at, reason })
    const name = file.slice(file.lastIndexOf('/') + 1, -PRESETS_SUFFIX.length)
    const surface = surfaces.get(name)
    if (surface === undefined) {
      problem('', `no surface named "${name}" in the contract (surfaces: ${[...surfaces.keys()].join(', ') || 'none'})`)
      continue
    }
    let json: unknown
    try {
      json = JSON.parse(await readFile(path, 'utf8'))
    } catch (error) {
      problem('', `not JSON: ${(error as Error).message}`)
      continue
    }
    const list = (json as { presets?: unknown } | null)?.presets
    if (json === null || typeof json !== 'object' || Array.isArray(json) || !Array.isArray(list)) {
      problem('', 'expected an object with a "presets" array')
      continue
    }
    const seen = new Set((result.presets[name] ?? []).map((preset) => preset.name))
    list.forEach((entry: unknown, index) => {
      const at = `presets[${index}]`
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return problem(at, 'expected an object with "name" and "props"')
      const { name: presetName, props } = entry as { name?: unknown; props?: unknown }
      if (typeof presetName !== 'string' || presetName.trim() === '') return problem(`${at}.name`, 'expected a non-empty string')
      if (seen.has(presetName)) return problem(`${at}.name`, `a second preset named ${JSON.stringify(presetName)}`)
      const errors = validateProps(surface.props, props ?? {}, `${at}.props`)
      if (errors.length > 0) {
        for (const error of errors) problem(error.path, error.reason)
        return
      }
      seen.add(presetName)
      ;(result.presets[name] ??= []).push({ name: presetName, props: (props ?? {}) as Record<string, unknown>, file })
    })
  }
  return result
}

export function formatProblem(problem: PresetProblem): string {
  return problem.path === '' ? `${problem.file}: ${problem.reason}` : `${problem.file}: ${problem.path}: ${problem.reason}`
}

/** Presets files under the project, sorted by path. */
async function findPresetFiles(project: string): Promise<string[]> {
  const found: string[] = []
  const visit = async (directory: string) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || SKIPPED.has(entry.name)) continue
      const path = join(directory, entry.name)
      if (entry.isDirectory()) await visit(path)
      else if (entry.isFile() && entry.name.endsWith(PRESETS_SUFFIX) && entry.name.length > PRESETS_SUFFIX.length) found.push(path)
    }
  }
  await visit(project)
  return found.sort()
}
