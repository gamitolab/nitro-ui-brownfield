// `nuib package` from packages installed into a project outside this repository, with nothing of the repository
// around. Packs both packages, installs the tarballs (and Nitro UI from the public registry) into a scratch copy of
// examples/surfaces, once with the hoisted and once with Bun's isolated linker, runs the installed bin with --plan,
// and checks every absolute path the plan names: it exists, or it is inside the scratch project, and none is inside
// this repository. No native build runs.
//
// Gated: it downloads Nitro UI and its dependencies. Run with
//   NUIB_INSTALL_TEST=1 bun test test/install
// The scratch directory is kept and printed (NUIB_INSTALL_TEST_SCRATCH reuses one).
import { beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'

const enabled = process.env.NUIB_INSTALL_TEST === '1'
const CLI = resolve(import.meta.dirname, '../..')
const LIBRARY = resolve(CLI, '../nitro-ui-brownfield')
const REPOSITORY = resolve(CLI, '../..')
const EXAMPLE = join(REPOSITORY, 'examples/surfaces')
const OURS = ['nitro-ui-brownfield', 'nitro-ui-brownfield-cli']

function sh(command: string[], options: { cwd?: string; env?: Record<string, string> } = {}) {
  const result = spawnSync(command[0]!, command.slice(1), { cwd: options.cwd, encoding: 'utf8', env: { ...process.env, ...options.env }, maxBuffer: 512 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(`${command.join(' ')} exited with ${result.status}:\n${(result.stderr || result.stdout).split('\n').slice(-30).join('\n')}`)
  return { stdout: result.stdout, stderr: result.stderr }
}

/** The repository's root and, for a worktree, the main checkout's: no plan path may be inside either. */
function repositoryRoots(): string[] {
  const top = sh(['git', 'rev-parse', '--show-toplevel'], { cwd: CLI }).stdout.trim()
  const common = resolve(CLI, sh(['git', 'rev-parse', '--git-common-dir'], { cwd: CLI }).stdout.trim())
  return [...new Set([top, dirname(common)].flatMap((path) => [path, realpathSync(path)]))]
}

/** Every absolute path in the plan: string values, `-Pname=/path`, `--flag=/path`, `-ffile-prefix-map=/a=b`, JSON in env values. */
export function absolutePaths(value: unknown, found = new Set<string>()): Set<string> {
  if (typeof value === 'string') {
    if (value.startsWith('[') && value.includes('"/')) return absolutePaths(JSON.parse(value), found)
    for (const piece of value.split(/[=\s]/)) if (isAbsolute(piece)) found.add(piece.replace(/\/+$/, '') || '/')
  } else if (Array.isArray(value)) {
    for (const item of value) absolutePaths(item, found)
  } else if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) absolutePaths(item, found)
  }
  return found
}

/** realpath of the longest existing prefix, plus the rest: compares /var and /private/var spellings. */
function canonical(path: string): string {
  let head = path
  const rest: string[] = []
  while (!existsSync(head)) {
    rest.unshift(head.slice(dirname(head).length + 1))
    head = dirname(head)
  }
  return join(realpathSync(head), ...rest)
}

const inside = (path: string, directory: string) => path === directory || path.startsWith(`${directory}/`)

describe.skipIf(!enabled)('nuib package --plan from installed tarballs', () => {
  const scratch = process.env.NUIB_INSTALL_TEST_SCRATCH ?? mkdtempSync(join(tmpdir(), 'nuib-installed-'))
  const tarballs = join(scratch, 'tarballs')
  const plans: Record<string, { project: string; plan: Record<string, any>; lock: string }> = {}

  beforeAll(() => {
    console.error(`installed-plan scratch: ${scratch}`)
    // The rig packs with --ignore-scripts, so build first: a stale dist/ would ship otherwise.
    mkdirSync(tarballs, { recursive: true })
    rmSync(tarballs, { recursive: true, force: true })
    mkdirSync(tarballs, { recursive: true })
    for (const directory of [LIBRARY, CLI]) {
      sh([process.execPath, 'scripts/build.ts'], { cwd: directory })
      sh([process.execPath, 'pm', 'pack', '--ignore-scripts', '--destination', tarballs], { cwd: directory })
    }
    const tarball = (name: string) => join(tarballs, readdirSync(tarballs).find((file) => file.startsWith(`${name}-0`))!)
    for (const layout of ['hoisted', 'isolated']) {
      const project = join(scratch, layout, 'app')
      mkdirSync(project, { recursive: true })
      for (const entry of ['src', 'app.json', 'tsconfig.json']) cpSync(join(EXAMPLE, entry), join(project, entry), { recursive: true })
      // A brownfield React project sits beside the native apps, and app.json names their projects; nitro-ui prepare
      // prepares a platform only when that directory exists. Empty directories stand in for the apps here.
      const app = JSON.parse(readFileSync(join(project, 'app.json'), 'utf8')) as { ios: { project: string }; android: { project: string } }
      for (const native of [app.ios.project, app.android.project]) mkdirSync(resolve(project, native), { recursive: true })
      const example = JSON.parse(readFileSync(join(EXAMPLE, 'package.json'), 'utf8'))
      const { hosts: _hosts, ...brownfield } = example.brownfield
      const manifest = {
        name: 'installed-plan-app',
        private: true,
        type: 'module',
        // Our two names come from the tarballs only, never from a registry.
        dependencies: { ...example.dependencies, 'nitro-ui-brownfield': `file:${tarball('nitro-ui-brownfield')}` },
        devDependencies: { 'nitro-ui-brownfield-cli': `file:${tarball('nitro-ui-brownfield-cli')}` },
        brownfield,
      }
      writeFileSync(join(project, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
      // An install cache of its own, without our names in it: the version is still 0.1.0, so a cached earlier
      // tarball could be served. Reusing a scratch directory reinstalls from scratch (Nitro UI stays cached).
      const cache = join(scratch, 'bun-cache')
      if (existsSync(cache)) for (const entry of readdirSync(cache)) if (OURS.some((name) => entry.startsWith(name))) rmSync(join(cache, entry), { recursive: true, force: true })
      rmSync(join(project, 'node_modules'), { recursive: true, force: true })
      rmSync(join(project, 'bun.lock'), { force: true })
      const install = sh([process.execPath, 'install', '--linker', layout, '--verbose'], { cwd: project, env: { BUN_INSTALL_CACHE_DIR: cache } })
      writeFileSync(join(scratch, layout, 'install.log'), install.stdout + install.stderr)
      const bin = join(project, 'node_modules/.bin/nuib')
      const run = sh([process.execPath, '--bun', bin, 'package', '--plan', '--platform', 'all'], { cwd: project })
      writeFileSync(join(scratch, layout, 'plan.json'), run.stdout)
      writeFileSync(join(scratch, layout, 'plan.stderr'), run.stderr)
      plans[layout] = { project, plan: JSON.parse(run.stdout), lock: readFileSync(join(project, 'bun.lock'), 'utf8') }
    }
  }, 900_000)

  for (const layout of ['hoisted', 'isolated']) {
    // The guarantee is the file: specifier; bun.lock shows what was resolved (Bun's verbose log names no URLs).
    test(`${layout}: our packages come from the tarballs, never from a registry`, () => {
      const { lock } = plans[layout]!
      for (const name of OURS) expect(lock).toContain(`"${name}": ["${name}@${tarballs}/${name}-0`)
    })

    test(`${layout}: the CLI and the library run from the project's node_modules`, () => {
      const { project, plan } = plans[layout]!
      const modules = realpathSync(join(project, 'node_modules'))
      expect(inside(canonical(plan.tools.library), modules)).toBe(true)
      expect(inside(canonical(plan.tools.nuib), modules)).toBe(true)
      expect(inside(canonical(plan.android.script.wrapper), canonical(plan.packages['nitro-ui-cli']))).toBe(true)
      expect(existsSync(plan.android.script.wrapper)).toBe(true)
      expect(plan.android.script.gradle[0].slice(0, 2)).toEqual(['sh', plan.android.script.wrapper])
      if (layout === 'isolated') expect(canonical(plan.tools.library)).toContain('/node_modules/.bun/')
    })

    test(`${layout}: outputs and caches are in the project's .nuib`, () => {
      const { project, plan } = plans[layout]!
      const nuib = join(canonical(project), '.nuib')
      for (const path of [plan.out, plan.cache, plan.android.script.repository, plan.android.script.aar, plan.android.script.pom, plan.android.packageAndroid.env.BUILD_DIRECTORY, plan.ios.engine.derivedData, plan.ios.outputs.xcframework]) {
        expect(inside(canonical(path), nuib)).toBe(true)
      }
      const gradle: string[] = plan.android.script.gradle[0]
      expect(gradle[gradle.indexOf('--project-cache-dir') + 1]).toBe(`${plan.android.packageAndroid.env.BUILD_DIRECTORY}/gradle-project-cache`)
    })

    test(`${layout}: every path in the plan exists or is inside the project, and none is inside this repository`, () => {
      const { project, plan } = plans[layout]!
      const root = canonical(project)
      const roots = repositoryRoots()
      const paths = [...absolutePaths(plan)]
      expect(paths.length).toBeGreaterThan(20)
      const bad = paths.filter((path) => !existsSync(path) && !inside(canonical(path), root))
      expect(bad).toEqual([])
      const inRepository = paths.filter((path) => roots.some((repository) => inside(path, repository) || inside(canonical(path), repository)))
      expect(inRepository).toEqual([])
    })
  }
})
