import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { spawnText } from '../spawn'

/**
 * The type check of `nuib check`: the project's own TypeScript, run as
 * `tsc --noEmit -p tsconfig.json --pretty false` from the project directory. The example projects type-check with
 * TypeScript 7, which ships no stable compiler API, so it is run as a process and its diagnostics are parsed.
 *
 * - No tsconfig.json: skipped, and the report says so. The contract is still read (the reader has its own defaults).
 * - A tsconfig.json but no `node_modules/.bin/tsc` in the project or an enclosing directory: failed, because the
 *   project declares a type check it cannot run.
 */
export interface TypeError {
  file?: string
  line?: number
  column?: number
  code?: string
  message: string
}

export interface TypeCheck {
  status: 'ok' | 'failed' | 'skipped'
  command?: string[]
  errors: TypeError[]
  note?: string
}

/** `node_modules/.bin/tsc` in the project or the nearest enclosing directory that has one. */
export function findTsc(project: string): string | undefined {
  let directory = resolve(project)
  while (true) {
    const candidate = join(directory, 'node_modules', '.bin', 'tsc')
    if (existsSync(candidate)) return candidate
    const parent = dirname(directory)
    if (parent === directory) return undefined
    directory = parent
  }
}

const DIAGNOSTIC = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/

export function parseTscOutput(output: string): TypeError[] {
  const errors: TypeError[] = []
  for (const line of output.split('\n')) {
    const match = DIAGNOSTIC.exec(line)
    if (match !== null) {
      errors.push({ file: match[1]!, line: Number(match[2]), column: Number(match[3]), code: match[4]!, message: match[5]! })
    } else if (/^\s+\S/.test(line) && errors.length > 0) {
      errors[errors.length - 1]!.message += `\n${line.trim()}`
    }
  }
  return errors
}

export async function runTypeCheck(project: string, options: { tsc?: string } = {}): Promise<TypeCheck> {
  if (!existsSync(join(project, 'tsconfig.json'))) {
    return { status: 'skipped', errors: [], note: 'no tsconfig.json: the type check was skipped (the contract is still read)' }
  }
  const tsc = 'tsc' in options ? options.tsc : findTsc(project)
  if (tsc === undefined) {
    return { status: 'failed', errors: [{ message: 'tsconfig.json exists but no TypeScript compiler is installed (node_modules/.bin/tsc); add typescript to devDependencies' }] }
  }
  const command = [tsc, '--noEmit', '-p', 'tsconfig.json', '--pretty', 'false']
  const { stdout, stderr, status } = await spawnText(command, { cwd: project })
  const output = `${stdout}${stderr}`
  const errors = parseTscOutput(output)
  if (status === 0 && errors.length === 0) return { status: 'ok', command, errors }
  if (errors.length === 0) errors.push({ message: `tsc exited with ${status}: ${output.trim().split('\n').slice(-10).join('\n')}` })
  return { status: 'failed', command, errors }
}
