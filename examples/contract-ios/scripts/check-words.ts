/**
 * The word check. With the contract library, app code reaches a React screen's provider without naming the screen
 * machinery: the host calls `Contracts.consume(Orders)`, and React calls `useProvide(Orders, …)`. The only place
 * where app code names a screen is the explicit form, `<screen>.consume(Orders)`, which asks one screen by its host.
 * This check reads the code of both example apps and fails when the words "surface" or "container" (any case)
 * appear anywhere else, except inside the names of the base library's API that a host must write to open a screen
 * at all (`SurfaceViewController`, `registerSurface`, …). It keeps the examples honest about that claim.
 *
 *   bun examples/contract-ios/scripts/check-words.ts    (from anywhere; checks both example apps)
 *
 * Checked: both apps' contract files, React code, the iOS host's Swift, the Android host's Kotlin and XML, and the
 * code blocks of each app's README. Not checked, and why:
 * - `src/contracts/generated/`, `.contract-module/`: written by the library's generator, not by the user.
 * - `node_modules/`, `.nitro/`, build folders: tools and dependencies.
 * - `scripts/`: these tools have to name the words to look for them.
 * - `ios/ContractIOSTests/`: tests of the base library's own screen activity API, not app code that uses contracts.
 * - README prose: instructions for people, not code a user copies.
 * - `*.xcodeproj`, Gradle files: generated or framework build configuration.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

/** Names of the base (`nitro-ui-brownfield`) a host must write to open a screen; the words inside them do not count. */
export const BASE_NAMES = ['SurfaceViewController', 'SurfaceHostView', 'SurfaceDescriptor', 'SurfaceValue', 'SurfaceFragment', 'registerSurface'] as const

const WORD = /surface|container/i
/** The explicit form: a receiver whose name contains "surface", then `.consume(`. */
const EXPLICIT = /\b\w*surface\w*\.consume\(/gi

/** The offending fragments of one line, after removing the explicit form and the base's names. */
export function offending(line: string): string | undefined {
  let rest = line.replace(EXPLICIT, '')
  for (const name of BASE_NAMES) rest = rest.split(name).join('')
  return WORD.test(rest) ? rest.trim() : undefined
}

const SKIP_DIRS = new Set(['node_modules', '.nitro', '.contract-module', 'generated', 'build', '.gradle', '.kotlin', '.cxx', 'scripts', 'DerivedData', 'ContractIOSTests'])
const CODE = /\.(ts|tsx|swift|kt|xml)$/

function walk(dir: string, out: string[]) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (!SKIP_DIRS.has(name) && !name.endsWith('.xcodeproj')) walk(path, out)
    } else if (CODE.test(name)) out.push(path)
  }
}

/** The fenced code blocks of a Markdown file, with their line numbers. */
function codeBlocks(text: string): [number, string][] {
  const lines: [number, string][] = []
  let inside = false
  text.split('\n').forEach((line, index) => {
    if (line.trimStart().startsWith('```')) inside = !inside
    else if (inside) lines.push([index + 1, line])
  })
  return lines
}

export function check(appDirs: string[]): string[] {
  const problems: string[] = []
  for (const app of appDirs) {
    const files: string[] = []
    walk(app, files)
    for (const file of files) {
      readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
        const bad = offending(line)
        if (bad !== undefined) problems.push(`${file}:${index + 1}: ${line.trim()}`)
      })
    }
    const readme = join(app, 'README.md')
    try {
      for (const [number, line] of codeBlocks(readFileSync(readme, 'utf8'))) {
        if (offending(line) !== undefined) problems.push(`${readme}:${number}: ${line.trim()}`)
      }
    } catch {
      // No README yet.
    }
  }
  return problems
}

if (import.meta.main) {
  const apps = join(import.meta.dir, '..', '..')
  const dirs = ['contract-ios', 'contract-android'].map((name) => join(apps, name))
  const problems = check(dirs)
  for (const problem of problems) console.log(relative(process.cwd(), problem.split(':')[0]!) + problem.slice(problem.indexOf(':')))
  console.log(`check-words: ${problems.length === 0 ? 'OK' : `${problems.length} line(s) use "surface" or "container" outside the explicit form`}`)
  process.exit(problems.length === 0 ? 0 : 1)
}
