// nuib patches install|verify|undo|status: applies the Nitro UI patch set to a user's app through Bun's
// `patchedDependencies`, checks it, and removes it. Bun applies the patches at `bun install`; this module adds what
// Bun does not do: the exact-version check before any write, the refusal to overwrite a user's patch, the hash check
// of the patched files, and an undo of exactly what install added. Every package name and version comes from the
// manifest of the patch set (manifest.ts).
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { addEntries, JsonTextError, parseJsonText, patchedDependenciesOf, removeEntries } from './json-text'
import { hashFile, loadManifest, PatchError, sha256, type Manifest, type PatchEntry } from './manifest'
import { copyState, directPullers, installedCopies, installedPackages, readInstalled, stalePreparedFiles } from './tree'
import { bunExecutable, onPath, spawnText } from '../spawn'

export const EXIT = {
  ok: 0,
  error: 1,
  usage: 2,
  notInstalled: 3,
  partial: 4,
  wrongVersion: 5,
  outOfSync: 6,
  prepareNeeded: 7,
  conflict: 8,
} as const

/** The one place that names our command and our directory in the app. */
export const COMMAND = 'nuib patches'
export const PATCH_DIR = 'patches/nuib'
export const STATE_FILE = `${PATCH_DIR}/state.json`
export const STATE_SCHEMA = 'nuib.nitro-ui-patches.state/1'
/** Where the shipped patch set lives: manifest.json plus the patch files. */
export const DEFAULT_PATCH_SET = join(import.meta.dirname, 'set')
const PREPARE = 'nitro-ui prepare --clean'

export type InstallRunner = (command: string[], cwd: string) => Promise<{ status: number; output: string }>

export interface PatchContext {
  /** The app root: the directory with package.json and bun.lock. */
  app: string
  patchSet?: string
  dryRun?: boolean
  /** false: do not run bun install, say to run it. Default true. */
  runInstall?: boolean
  runner?: InstallRunner
  print?: (line: string) => void
  printError?: (line: string) => void
}

interface State {
  schema: typeof STATE_SCHEMA
  label: string
  manifestSha256: string
  /** installing: install stopped before it finished; undoing: undo did. */
  phase: 'installing' | 'installed' | 'undoing'
  /** Whether install created the patchedDependencies block (undo then removes it when empty). */
  createdBlock: boolean
  /** The text of an empty patchedDependencies block that existed before install, restored by undo. */
  emptyBlock?: string
  createdDirectories: string[]
  keys: Record<string, string>
  files: Record<string, string>
  packageJsonSha256Before: string
}


export const bunInstall: InstallRunner = async (command, cwd) => {
  const { stdout, stderr, status } = await spawnText(command, { cwd })
  return { status, output: `${stderr}${stdout}` }
}

interface Io {
  ctx: Required<Pick<PatchContext, 'app' | 'patchSet' | 'dryRun' | 'runInstall' | 'runner'>>
  out: (line: string) => void
  err: (line: string) => void
}

function io(ctx: PatchContext): Io {
  const out = ctx.print ?? console.log
  return {
    ctx: {
      app: resolve(ctx.app),
      patchSet: ctx.patchSet ?? DEFAULT_PATCH_SET,
      dryRun: ctx.dryRun ?? false,
      runInstall: ctx.runInstall ?? true,
      runner: ctx.runner ?? bunInstall,
    },
    out,
    err: ctx.printError ?? ctx.print ?? console.error,
  }
}

/** Runs a handler; expected failures print one actionable message (no stack) and return their exit code. */
async function guarded(ctx: PatchContext, body: (io: Io) => Promise<number>): Promise<number> {
  const handle = io(ctx)
  try {
    return await body(handle)
  } catch (error) {
    if (error instanceof PatchError) {
      handle.err(`${COMMAND}: ${error.message}`)
      return error.code
    }
    if (error instanceof JsonTextError) {
      handle.err(`${COMMAND}: cannot read package.json: ${error.message}. Nothing was changed.`)
      return EXIT.error
    }
    throw error
  }
}

const ours = (entry: PatchEntry) => ({ key: `${entry.name}@${entry.version}`, value: `${PATCH_DIR}/${entry.file}` })
const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`
const entries = (n: number) => plural(n, 'patchedDependencies entry', 'patchedDependencies entries')

function readPackageJson(app: string): string {
  const path = join(app, 'package.json')
  if (!existsSync(path)) throw new PatchError(`no package.json in ${app}. Run it from the app root (or pass --app <dir>).`, EXIT.error)
  return readFileSync(path, 'utf8')
}

function readState(app: string): State | undefined {
  const path = join(app, STATE_FILE)
  if (!existsSync(path)) return undefined
  try {
    const state = JSON.parse(readFileSync(path, 'utf8')) as State
    if (state.schema !== STATE_SCHEMA || typeof state.keys !== 'object' || typeof state.files !== 'object') throw new Error()
    return state
  } catch {
    throw new PatchError(`${STATE_FILE} is not a state file this nuib can read. Restore it from version control, or delete it and run ${COMMAND} undo.`, EXIT.outOfSync)
  }
}

function writeState(app: string, state: State) {
  writeFileSync(join(app, STATE_FILE), JSON.stringify(state, null, 2) + '\n')
}

/** Why Bun cannot apply patches from `app`: another package manager manages it, or it is a workspace member (Bun
 * reads `patchedDependencies` only from the root). Undefined when `app` is a root Bun can patch. */
function bunRootProblem(app: string): string | undefined {
  if (existsSync(join(app, 'bun.lock')) || existsSync(join(app, 'bun.lockb'))) return undefined
  const other = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml'].find((f) => existsSync(join(app, f)))
  if (other !== undefined) {
    return `this app has ${other} and no bun.lock. The Nitro UI patches are applied by Bun only (the Nitro UI CLI requires Bun).`
  }
  for (let dir = dirname(app); dir !== dirname(dir); dir = dirname(dir)) {
    if (existsSync(join(dir, 'bun.lock')) || existsSync(join(dir, 'bun.lockb'))) {
      return `${app} has no bun.lock but ${dir} has: Bun reads patchedDependencies only from the root package.json. Run ${COMMAND} with --app ${dir}.`
    }
  }
  return undefined
}

/** Bun only: refuse an app another package manager manages, or a workspace member (Bun reads only the root). */
function requireBunRoot(app: string) {
  const problem = bunRootProblem(app)
  if (problem !== undefined) throw new PatchError(`${problem} Nothing was changed.`, EXIT.error)
}

/** The app's direct dependencies, by name: whether each is a dev dependency. Empty when package.json cannot be read. */
function directDependencies(app: string): Map<string, boolean> {
  const direct = new Map<string, boolean>()
  try {
    const pkg = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8')) as Record<string, unknown>
    for (const [field, dev] of [['dependencies', false], ['devDependencies', true]] as const) {
      const map = pkg[field]
      if (typeof map === 'object' && map !== null) for (const name of Object.keys(map)) if (!direct.has(name)) direct.set(name, dev)
    }
  } catch {
    // An unreadable package.json is reported by the command itself; here it only means no other package is moved.
  }
  return direct
}

const and = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)

/**
 * The exact-version check. Undefined when every package of the manifest is installed at its supported version.
 *
 * When it fails, the one command also moves the other packages of the same release that the app lists directly
 * (dependencies or devDependencies): a package is of the same release when its installed package.json names the same
 * repository as an installed copy of a patched package, and its installed version is one of the mismatching installed
 * versions of the patched packages (it then moves to the supported version that mismatching version maps to). Left
 * behind, such a package keeps its own copies of the patched packages at the old version. For a patched package
 * installed at two versions, each old copy is traced to the direct dependencies of the app that pull it.
 */
function versionFailure(app: string, manifest: Manifest, then: string, changed: boolean): string | undefined {
  if (!existsSync(join(app, 'node_modules'))) return `node_modules is missing in ${app}. Run bun install first, then ${COMMAND} ${then}.`
  const mismatching = manifest.patches.flatMap((entry) => {
    const copies = installedCopies(app, entry.name)
    const versions = [...new Set(copies.map((c) => c.version))]
    return versions.length === 1 && versions[0] === entry.version ? [] : [{ entry, copies, versions }]
  })
  if (mismatching.length === 0) return undefined

  const direct = directDependencies(app)
  const patchedNames = new Set(manifest.patches.map((e) => e.name))
  const repositories = new Set<string>()
  for (const entry of manifest.patches) {
    for (const copy of installedCopies(app, entry.name)) {
      const repository = readInstalled(copy.dir)?.repository
      if (repository !== undefined) repositories.add(repository)
    }
  }
  // Each mismatching installed version moves to the supported version of the packages installed at it; a version
  // that would map to two supported versions moves nothing.
  const target = new Map<string, string | null>()
  for (const { entry, versions } of mismatching) {
    for (const version of versions) {
      if (version === entry.version) continue
      const known = target.get(version)
      target.set(version, known === undefined || known === entry.version ? entry.version : null)
    }
  }
  const train: { name: string; from: string; to: string }[] = []
  for (const name of [...direct.keys()].sort()) {
    if (patchedNames.has(name)) continue
    const pkg = readInstalled(join(app, 'node_modules', name))
    const to = pkg === undefined ? undefined : target.get(pkg.version)
    if (pkg === undefined || pkg.name !== name || pkg.repository === undefined || !repositories.has(pkg.repository) || to == null) continue
    train.push({ name, from: pkg.version, to })
  }
  const moved = new Set([...patchedNames, ...train.map((t) => t.name)])

  const lines: string[] = []
  const notMoved = new Set<string>()
  let packages: ReturnType<typeof installedPackages> | undefined
  for (const { entry, copies, versions } of mismatching) {
    let installed = versions.length === 0 ? 'not installed' : `installed ${versions.join(' and ')}`
    if (versions.length > 1) {
      packages ??= installedPackages(app)
      const notes: string[] = []
      for (const version of versions.filter((v) => v !== entry.version)) {
        const pullers = [...new Set(copies.filter((c) => c.version === version).flatMap((c) => directPullers(app, new Set(direct.keys()), realpathSync(c.dir), packages)))].sort()
        if (pullers.length === 0) continue
        notes.push(`${version} through ${pullers.join(', ')}`)
        for (const puller of pullers) if (!moved.has(puller.slice(0, puller.lastIndexOf('@')))) notMoved.add(puller)
      }
      if (notes.length > 0) installed += ` (${notes.join('; ')})`
    }
    lines.push(`  ${entry.name}: ${installed}, supported ${entry.version}`)
  }
  const wanted = [...mismatching.map(({ entry }) => `${entry.name}@${entry.version}`), ...train.map((t) => `${t.name}@${t.to}`)]
  const message = [
    `this release of nuib supports ${manifest.label} only. These packages are not at the supported version:`,
    ...lines,
    // One command for all of them: Bun's `add` keeps a package that package.json lists under devDependencies there.
    `${changed ? 'Nothing was changed. ' : ''}Install the supported versions with this one command (a dev dependency stays a dev dependency):`,
    `  bun add --exact ${wanted.join(' ')}`,
  ]
  if (train.length > 0) {
    const one = train.length === 1
    const from = and([...new Set(train.map((t) => t.from))])
    message.push(
      `It also moves ${and(train.map((t) => t.name))}: your app lists ${one ? 'it' : 'them'} at ${from} and ${one ? 'it is' : 'they are'} published from the same repository, so moving only the packages above can leave ${from} copies of them installed.`,
    )
  }
  if (notMoved.size > 0) {
    const one = notMoved.size === 1
    message.push(`${and([...notMoved].sort())} also ${one ? 'pulls' : 'pull'} an old copy, and this command does not move ${one ? 'it' : 'them'}: upgrade ${one ? 'it' : 'them'} to a release made for ${manifest.label}.`)
  }
  message.push(`then run: ${COMMAND} ${then}`)
  return message.join('\n')
}

interface TreeReport {
  rows: string[]
  patched: boolean
  original: boolean
}

function treeReport(app: string, manifest: Manifest, want: 'after' | 'before'): TreeReport {
  const rows: string[] = []
  let patched = true
  let original = true
  for (const entry of manifest.patches) {
    const { key } = ours(entry)
    const total = Object.keys(entry.files).length
    for (const copy of installedCopies(app, entry.name).filter((c) => c.version === entry.version)) {
      const state = copyState(copy.dir, entry, want)
      const where = installedCopies(app, entry.name).length > 1 ? ` (${copy.dir.slice(app.length + 1)})` : ''
      if (state.kind !== 'patched') patched = false
      if (state.kind !== 'original') original = false
      if (state.kind === 'patched') rows.push(`  ${key}${where}: patched (${plural(total, 'file')})`)
      else if (state.kind === 'original') rows.push(want === 'after' ? `  ${key}${where}: not applied (the package has its original files)` : `  ${key}${where}: original (${plural(total, 'file')})`)
      else rows.push(`  ${key}${where}: PARTIAL, ${state.differ.length} of ${total} files differ from the ${want === 'after' ? 'patched' : 'original'} content: ${state.differ.join(', ')}`)
    }
  }
  return { rows, patched, original }
}

interface Ownership {
  packageText: string
  patchedDependencies: Record<string, string>
  state: State | undefined
  /** Keys of package.json that are ours: recorded in the state file, or pointing into PATCH_DIR. */
  keys: string[]
  /** Files of ours that exist under PATCH_DIR (patch files, then the state file). */
  files: string[]
}

function ownership(app: string, manifest: Manifest): Ownership {
  const packageText = readPackageJson(app)
  const patchedDependencies = patchedDependenciesOf(packageText)
  const state = readState(app)
  const keys = Object.entries(patchedDependencies)
    .filter(([key, value]) => state?.keys[key] === value || value.startsWith(`${PATCH_DIR}/`))
    .map(([key]) => key)
  // A file is ours when the state file records it, or (without a record) when its bytes are exactly a patch of ours:
  // a foreign file at one of our destinations is never counted, so undo never deletes it.
  const inside = (f: string) => f.startsWith(`${PATCH_DIR}/`) && !f.split('/').includes('..') && f !== STATE_FILE
  const recorded = new Set(Object.keys(state?.files ?? {}).filter(inside))
  const identical = manifest.patches.filter((e) => hashFile(join(app, ours(e).value)) === e.sha256).map((e) => ours(e).value)
  const files = [...new Set([...identical, ...recorded])].filter((f) => existsSync(join(app, f)))
  if (state !== undefined) files.push(STATE_FILE)
  return { packageText, patchedDependencies, state, keys, files }
}

/** What the manifest records about where the patches come from: each npm tarball. */
function provenanceRows(manifest: Manifest): string[] {
  const rows: string[] = []
  for (const entry of manifest.patches) if (entry.tarball !== undefined) rows.push(`  ${ours(entry).key}: made against the npm tarball ${entry.tarball.integrity}`)
  return rows
}

/** The report verify and status print: [exit code, lines]. The provenance rows go after the indented rows, before
 * the first closing line (exit 7 has one closing line per stale file). */
async function inspect(app: string, patchSet: string, then: string): Promise<[number, string[]]> {
  const manifest = await loadManifest(patchSet)
  // A workspace member has none of the patched packages in its own node_modules: say where to run instead of
  // reporting them as not installed.
  const root = bunRootProblem(app)
  if (root !== undefined) return [EXIT.error, [`${COMMAND}: ${root}`]]
  const [code, lines] = await inspectTree(app, manifest, then)
  if (code === EXIT.wrongVersion || code === EXIT.error) return [code, lines]
  const closing = lines.findIndex((line) => line.startsWith(`${COMMAND}:`))
  const at = closing === -1 ? lines.length : closing
  return [code, [...lines.slice(0, at), ...provenanceRows(manifest), ...lines.slice(at)]]
}

async function inspectTree(app: string, manifest: Manifest & { sha256: string }, then: string): Promise<[number, string[]]> {
  const own = ownership(app, manifest)
  const versions = versionFailure(app, manifest, then, false)
  if (versions !== undefined) return [existsSync(join(app, 'node_modules')) ? EXIT.wrongVersion : EXIT.error, [`${COMMAND}: ${versions}`]]
  if (own.state === undefined && own.keys.length === 0 && own.files.length === 0) {
    const tree = treeReport(app, manifest, 'after')
    if (tree.original) return [EXIT.notInstalled, [`${COMMAND}: the ${manifest.label} patches are not installed. Install them with: ${COMMAND} install`]]
    return [EXIT.partial, [...tree.rows, `${COMMAND}: the ${manifest.label} patches are not installed, but node_modules has patched files. Reinstall the packages with: rm -rf node_modules && bun install`]]
  }
  const problems: string[] = []
  const state = own.state
  if (state === undefined) problems.push(`  ${STATE_FILE} is missing, but package.json or ${PATCH_DIR}/ has nuib patch entries`)
  else if (state.manifestSha256 !== manifest.sha256) problems.push(`  ${STATE_FILE} records the ${state.label} patch set installed by another nuib version, not this one (${manifest.label})`)
  else if (state.phase === 'installing') problems.push(`  an ${COMMAND} install did not finish`)
  if (state?.phase === 'undoing') problems.push(`  an ${COMMAND} undo did not finish`)
  else {
    for (const entry of manifest.patches) {
      const { key, value } = ours(entry)
      if (own.patchedDependencies[key] !== value) problems.push(`  package.json has no patchedDependencies entry "${key}": "${value}"${state?.keys[key] !== undefined ? ` (${STATE_FILE} records it)` : ''}`)
      const hash = hashFile(join(app, value))
      if (hash === null) problems.push(`  ${value} is missing`)
      else if (hash !== entry.sha256) problems.push(`  ${value} differs from the patch nuib installs`)
    }
  }
  if (problems.length > 0) {
    return [EXIT.outOfSync, [...problems, `${COMMAND}: package.json, ${PATCH_DIR}/ and ${STATE_FILE} disagree. Restore them with ${COMMAND} install, or remove them with ${COMMAND} undo.`]]
  }
  const tree = treeReport(app, manifest, 'after')
  if (tree.patched) {
    const stale = manifest.patches.flatMap((e) => stalePreparedFiles(app, e, 'after'))
    if (stale.length > 0) return [EXIT.prepareNeeded, [...tree.rows, ...stale.map((s) => `${COMMAND}: ${s} is older than the installed patches. Run: ${PREPARE}`)]]
    return [EXIT.ok, [...tree.rows, `${COMMAND}: the ${manifest.label} patches are installed and verified.`]]
  }
  if (tree.original) return [EXIT.partial, [...tree.rows, `${COMMAND}: the patch entries are in package.json but not applied to node_modules. Run: bun install`]]
  return [EXIT.partial, [...tree.rows, `${COMMAND}: the ${manifest.label} patches are partially applied. Reinstall the packages with: rm -rf node_modules && bun install`]]
}

export async function verify(ctx: PatchContext): Promise<number> {
  return guarded(ctx, async ({ ctx: c, out, err }) => {
    const [code, lines] = await inspect(c.app, c.patchSet, 'verify')
    for (const line of lines) (code === EXIT.ok ? out : err)(line)
    return code
  })
}

/** Read-only summary: the same report as verify, always exit 0 (unless the patch set itself cannot be read). */
export async function status(ctx: PatchContext): Promise<number> {
  return guarded(ctx, async ({ ctx: c, out }) => {
    const [, lines] = await inspect(c.app, c.patchSet, 'install')
    for (const line of lines) out(line)
    return EXIT.ok
  })
}

async function runInstall(c: Io['ctx'], err: (line: string) => void, out: (line: string) => void, after: string): Promise<boolean> {
  out(`${COMMAND}: running bun install`)
  const result = await c.runner([bunExecutable(), 'install'], c.app)
  if (result.status === 0) return true
  const tail = result.output.trim().split('\n').slice(-25).join('\n')
  err(`${COMMAND}: bun install failed (exit ${result.status}):\n${tail}\n${after}`)
  return false
}

export async function install(ctx: PatchContext): Promise<number> {
  return guarded(ctx, async ({ ctx: c, out, err }) => {
    const manifest = await loadManifest(c.patchSet)
    requireBunRoot(c.app)
    const own = ownership(c.app, manifest)
    const { state, patchedDependencies } = own
    if (state !== undefined && state.manifestSha256 !== manifest.sha256) {
      throw new PatchError(`${STATE_FILE} records the ${state.label} patch set from another nuib version. Run ${COMMAND} undo, then ${COMMAND} install. Nothing was changed.`, EXIT.outOfSync)
    }
    if (state?.phase === 'undoing') throw new PatchError(`an ${COMMAND} undo did not finish. Run ${COMMAND} undo first. Nothing was changed.`, EXIT.outOfSync)
    const versions = versionFailure(c.app, manifest, 'install', true)
    if (versions !== undefined) throw new PatchError(versions, existsSync(join(c.app, 'node_modules')) ? EXIT.wrongVersion : EXIT.error)

    for (const entry of manifest.patches) {
      const { key, value } = ours(entry)
      const existing = patchedDependencies[key]
      if (existing !== undefined && existing !== value) {
        throw new PatchError(
          `package.json already patches ${key} with ${existing}. Bun allows one patch per package version, so the ${manifest.label} patch cannot be added next to yours. ` +
            `Nothing was changed. Remove that entry from patchedDependencies (your patch file can stay), then run ${COMMAND} install again.`,
          EXIT.conflict,
        )
      }
      const hash = hashFile(join(c.app, value))
      if (hash !== null && hash !== entry.sha256 && state?.files[value] === undefined) {
        throw new PatchError(
          `${value} already exists and is not the file nuib installs (its content differs and ${STATE_FILE} does not record it). Nothing was changed. Move that file elsewhere, then run ${COMMAND} install again.`,
          EXIT.conflict,
        )
      }
    }

    const toAdd = manifest.patches.filter((e) => patchedDependencies[ours(e).key] === undefined)
    const toWrite = manifest.patches.filter((e) => hashFile(join(c.app, ours(e).value)) !== e.sha256)
    const edit = toAdd.length > 0 ? addEntries(own.packageText, toAdd.map((e) => [ours(e).key, ours(e).value])) : undefined
    const createdDirectories = state?.createdDirectories ?? ['patches', PATCH_DIR].filter((d) => !existsSync(join(c.app, d)))
    const next: State = {
      schema: 'nuib.nitro-ui-patches.state/1',
      label: manifest.label,
      manifestSha256: manifest.sha256,
      phase: 'installed',
      createdBlock: state?.createdBlock ?? edit?.createdBlock ?? false,
      ...((state?.emptyBlock ?? edit?.emptyBlock) !== undefined ? { emptyBlock: state?.emptyBlock ?? edit?.emptyBlock } : {}),
      createdDirectories,
      keys: Object.fromEntries(manifest.patches.map((e) => [ours(e).key, ours(e).value])),
      files: Object.fromEntries(manifest.patches.map((e) => [ours(e).value, e.sha256])),
      packageJsonSha256Before: state?.packageJsonSha256Before ?? sha256(own.packageText),
    }
    const stateChanged = state === undefined || JSON.stringify(state) !== JSON.stringify(next)

    if (!edit && toWrite.length === 0 && !stateChanged) {
      const tree = treeReport(c.app, manifest, 'after')
      if (tree.patched) {
        out(`${COMMAND}: ${manifest.label} patches are already installed and verified. Nothing was changed.`)
        return EXIT.ok
      }
    }

    if (c.dryRun) {
      out(`${COMMAND} install --dry-run: would change:`)
      if (edit) out(`  package.json: add patchedDependencies entries ${toAdd.map((e) => ours(e).key).join(', ')}`)
      for (const e of toWrite) out(`  ${existsSync(join(c.app, ours(e).value)) ? 'replace' : 'create'} ${ours(e).value}`)
      if (stateChanged) out(`  ${state === undefined ? 'create' : 'update'} ${STATE_FILE}`)
      out(c.runInstall ? '  run bun install, then verify the patched files' : '  (bun install not run: --no-install)')
      out('Nothing was changed.')
      return EXIT.ok
    }

    // Journal first: the state file names everything this install is about to add, so undo works from any point.
    for (const dir of ['patches', PATCH_DIR]) mkdirSync(join(c.app, dir), { recursive: true })
    writeState(c.app, { ...next, phase: 'installing' })
    for (const e of toWrite) copyFileSync(join(c.patchSet, e.file), join(c.app, ours(e).value))
    if (edit) writeFileSync(join(c.app, 'package.json'), edit.text)
    writeState(c.app, next)
    if (edit) out(`${COMMAND}: added ${entries(toAdd.length)} to package.json: ${toAdd.map((e) => ours(e).key).join(', ')}`)
    if (toWrite.length > 0) out(`${COMMAND}: copied ${plural(toWrite.length, 'patch file')} to ${PATCH_DIR}/`)

    if (!c.runInstall) {
      out(`${COMMAND}: bun install was not run (--no-install). Run bun install, then ${COMMAND} verify.`)
      return EXIT.ok
    }
    const after = `The patch entries are in place. Fix the problem and run bun install, then ${COMMAND} verify; or remove them with ${COMMAND} undo.`
    if (!(await runInstall(c, err, out, after))) return EXIT.error
    const tree = treeReport(c.app, manifest, 'after')
    if (!tree.patched) {
      for (const row of tree.rows) err(row)
      err(`${COMMAND}: bun install ran, but the packages are not patched as expected. Reinstall them with: rm -rf node_modules && bun install, then run ${COMMAND} verify.`)
      return EXIT.partial
    }
    for (const row of tree.rows) out(row)
    out(`${COMMAND}: ${manifest.label} patches installed and verified.`)
    out(`Next: run ${PREPARE} (the Nitro UI CLI copies Package.swift and keeps native build caches). Commit package.json, bun.lock and ${PATCH_DIR}/.`)
    return EXIT.ok
  })
}

export async function undo(ctx: PatchContext): Promise<number> {
  return guarded(ctx, async ({ ctx: c, out, err }) => {
    const manifest = await loadManifest(c.patchSet)
    const own = ownership(c.app, manifest)
    const { state } = own
    if (state === undefined && own.keys.length === 0 && own.files.length === 0) {
      out(`${COMMAND}: nothing to undo: no ${manifest.label} patches from nuib are installed.`)
      return EXIT.ok
    }
    const removeBlock = state === undefined ? true : state.createdBlock
    const newText = own.keys.length > 0 ? removeEntries(own.packageText, own.keys, { removeBlock, emptyBlock: state?.emptyBlock }) : own.packageText
    const blockGone = parseJsonText(newText).value.patchedDependencies === undefined && parseJsonText(own.packageText).value.patchedDependencies !== undefined
    const patchFiles = own.files.filter((f) => f !== STATE_FILE)

    if (c.dryRun) {
      out(`${COMMAND} undo --dry-run: would change:`)
      if (own.keys.length > 0) out(`  package.json: remove patchedDependencies entries ${own.keys.join(', ')}${blockGone ? ' (and the then empty patchedDependencies block)' : ''}`)
      for (const f of own.files) out(`  delete ${f}`)
      out(c.runInstall ? '  run bun install, then verify the packages are original' : '  (bun install not run: --no-install)')
      out('Nothing was changed.')
      return EXIT.ok
    }

    // Journal first: while the state says "undoing", a failed reinstall is finished by the next undo.
    mkdirSync(join(c.app, PATCH_DIR), { recursive: true })
    const journal: State = state ?? {
      schema: STATE_SCHEMA,
      label: manifest.label,
      manifestSha256: manifest.sha256,
      phase: 'undoing',
      createdBlock: true,
      createdDirectories: [PATCH_DIR],
      keys: {},
      files: {},
      packageJsonSha256Before: '',
    }
    writeState(c.app, { ...journal, phase: 'undoing' })
    if (newText !== own.packageText) writeFileSync(join(c.app, 'package.json'), newText)
    for (const f of patchFiles) rmSync(join(c.app, f), { force: true })
    if (own.keys.length > 0) out(`${COMMAND}: removed ${entries(own.keys.length)} from package.json: ${own.keys.join(', ')}`)

    if (!c.runInstall) {
      out(`${COMMAND}: bun install was not run (--no-install). Run bun install, then ${COMMAND} undo again to verify and remove ${STATE_FILE}.`)
      return EXIT.ok
    }
    const after = `The nuib entries are removed from package.json, but node_modules still has the patched files. Fix the problem and run ${COMMAND} undo again.`
    if (!(await runInstall(c, err, out, after))) return EXIT.error
    if (journal.manifestSha256 === manifest.sha256) {
      const tree = treeReport(c.app, manifest, 'before')
      if (!tree.original) {
        for (const row of tree.rows) err(row)
        err(`${COMMAND}: bun install ran, but these packages still differ from the original. Reinstall them with: rm -rf node_modules && bun install, then run ${COMMAND} undo again.`)
        return EXIT.partial
      }
      for (const row of tree.rows) out(row)
    } else {
      out(`${COMMAND}: the packages were not compared with their original files: ${STATE_FILE} records another patch set (${journal.label}).`)
    }
    rmSync(join(c.app, STATE_FILE), { force: true })
    for (const dir of [...journal.createdDirectories].filter((d) => d === 'patches' || d === PATCH_DIR).sort((a, b) => b.length - a.length)) {
      const path = join(c.app, dir)
      if (existsSync(path) && readdirSync(path).length === 0) rmdirSync(path)
    }
    const current = sha256(readFileSync(join(c.app, 'package.json')))
    if (journal.packageJsonSha256Before === current) out(`${COMMAND}: package.json is byte-identical to before ${COMMAND} install.`)
    else if (journal.packageJsonSha256Before !== '') out(`${COMMAND}: package.json differs from before ${COMMAND} install only by changes made after it; the nuib entries were removed.`)
    out(`${COMMAND}: the ${manifest.label} patches are removed and the packages verified as original.`)
    out(`Next: run ${PREPARE} (the Nitro UI CLI copies Package.swift and keeps native build caches).`)
    return EXIT.ok
  })
}

export const usage = `${COMMAND} <install|verify|undo|status> [options]

Applies the Nitro UI patch set this nuib ships to the app, through Bun's patchedDependencies: the patch files go to
${PATCH_DIR}/, package.json gets one patchedDependencies entry per patched package, and bun install applies them.

  install   check that every patched package is installed at exactly the supported version (nothing is written
            otherwise), add the patch files and entries, run bun install, verify the patched files
  verify    check package.json, ${PATCH_DIR}/ and the patched files in node_modules; exit codes:
            0 installed and verified, 3 not installed, 4 partially applied or not applied, 5 wrong version,
            6 package.json and ${STATE_FILE} disagree, 7 run ${PREPARE}
  undo      remove exactly what install added, run bun install, verify the packages are original
  status    print the same report as verify, always exit 0

After install or undo run: ${PREPARE}

Options:
  --app <dir>         the app root with package.json and bun.lock (default: the current directory)
  --dry-run           install, undo: print what would change and change nothing
  --no-install        install, undo: do not run bun install; say to run it
  -h, --help          this text`

export interface ParsedPatches {
  subcommand: 'install' | 'verify' | 'undo' | 'status'
  context: PatchContext
}

export function parsePatchesArguments(args: string[], cwd: string): ParsedPatches | 'help' {
  const [subcommand, ...rest] = args
  if (subcommand === undefined || subcommand === '-h' || subcommand === '--help') return 'help'
  if (subcommand !== 'install' && subcommand !== 'verify' && subcommand !== 'undo' && subcommand !== 'status') {
    throw new PatchError(`unknown subcommand "${subcommand}". Use install, verify, undo or status (${COMMAND} --help).`, EXIT.usage)
  }
  const context: PatchContext = { app: cwd }
  for (let index = 0; index < rest.length; index++) {
    const argument = rest[index]!
    const value = () => {
      const next = rest[++index]
      if (next === undefined || next.startsWith('--')) throw new PatchError(`${argument} needs a value`, EXIT.usage)
      return next
    }
    switch (argument) {
      case '-h':
      case '--help':
        return 'help'
      case '--app':
        context.app = resolve(cwd, value())
        break
      case '--patch-set':
        context.patchSet = resolve(cwd, value())
        break
      case '--dry-run':
      case '--no-install':
        if (subcommand !== 'install' && subcommand !== 'undo') throw new PatchError(`${argument} applies to install and undo only`, EXIT.usage)
        if (argument === '--dry-run') context.dryRun = true
        else context.runInstall = false
        break
      default:
        throw new PatchError(`unknown option "${argument}" (${COMMAND} --help).`, EXIT.usage)
    }
  }
  return { subcommand, context }
}

/** The command layer of `nuib patches ...`, registered in cli.ts. Returns the exit code. */
export async function patchesCommand(args: string[], cwd: string, overrides: Partial<PatchContext> = {}): Promise<number> {
  const print = overrides.print ?? console.log
  const printError = overrides.printError ?? overrides.print ?? console.error
  let parsed: ParsedPatches | 'help'
  try {
    parsed = parsePatchesArguments(args, cwd)
  } catch (error) {
    printError(`${COMMAND}: ${(error as Error).message}`)
    return error instanceof PatchError ? error.code : EXIT.usage
  }
  if (parsed === 'help') {
    print(usage)
    return args.length === 0 ? EXIT.usage : EXIT.ok
  }
  const context = { ...parsed.context, ...overrides }
  // install and undo run `bun install`; under Node, refuse before changing anything when bun is not on PATH.
  const runsInstall = (parsed.subcommand === 'install' || parsed.subcommand === 'undo') && context.dryRun !== true && context.runInstall !== false
  if (runsInstall && context.runner === undefined && process.versions.bun === undefined && !onPath('bun')) {
    printError(`${COMMAND}: Bun is required (https://bun.sh): ${parsed.subcommand} runs bun install so the Nitro UI packages are reinstalled ${parsed.subcommand === 'install' ? 'with' : 'without'} the patch set, and bun is not on PATH. Nothing was changed.`)
    return EXIT.error
  }
  const handler = { install, verify, undo, status }[parsed.subcommand]
  try {
    return await handler(context)
  } catch (error) {
    printError(`${COMMAND}: ${parsed.subcommand} failed: ${(error as Error).message}`)
    return EXIT.error
  }
}
