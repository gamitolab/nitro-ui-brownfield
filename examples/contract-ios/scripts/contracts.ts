/**
 * Generates this app's contract set and stages the library's native module with it. Run from the app's root; both
 * example apps use this one script (`bun run setup` runs it, then `nitro-ui prepare`).
 *
 *   bun ../contract-ios/scripts/contracts.ts             generate and stage
 *   bun ../contract-ios/scripts/contracts.ts --check     write nothing; exit 1 when the output is missing or stale
 *   bun ../contract-ios/scripts/contracts.ts --variant   stage the contract-mismatch case (README, "Running the
 *                                                        scenarios"): the same set, but with src/contracts-variant/
 *                                                        replacing the files it names
 *
 * Where the output goes (README, "Where generated code lives"):
 *
 * - The library compiles its generated native code only from its own folders `generated/` and `nitrogen/generated`
 *   (its Package.swift and android/library/build.gradle.kts), because the generated adapters use the library's
 *   package-internal symbols. So the native half of an app's contract set must sit inside the library's directory.
 * - In this repository the library is a workspace source package, so writing there would edit the library itself.
 *   The script therefore copies the library (without its `generated/` placeholder: it ships no contract code) to
 *   `<app>/.contract-module/`, writes the app's specs, Swift and Kotlin into that copy, runs nitrogen there, and links
 *   `<app>/node_modules/nitro-ui-brownfield-contract` to the copy. `nitro-ui prepare`, the Swift package and the
 *   Gradle settings all resolve the library through `node_modules`, so they pick the copy up. In an app that installs
 *   the library from a registry, the same outputs would go straight into `node_modules/nitro-ui-brownfield-contract`.
 * - The TypeScript half goes next to the contracts, in `src/contracts/generated/`.
 *
 * Nothing it writes is committed: `.contract-module/`, `src/contracts/generated/` and `node_modules/` are ignored.
 * A `bun install` at the repository root links `node_modules/nitro-ui-brownfield-contract` back to the workspace
 * package; run the script again after it.
 */
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'

const LIBRARY = 'nitro-ui-brownfield-contract'
const app = process.cwd()
const args = process.argv.slice(2)
const check = args.includes('--check')
const variant = args.includes('--variant')

function fail(message: string): never {
  console.error(`contracts: ${message}`)
  process.exit(1)
}

/** The library's source directory: the workspace package, never a previously staged copy. */
function librarySource(): string {
  const repoPackages = join(app, '..', '..', 'packages', LIBRARY)
  if (existsSync(join(repoPackages, 'package.json'))) return realpathSync(repoPackages)
  fail(`cannot find the library at ${repoPackages}`)
}

const source = librarySource()
const stageRoot = join(app, '.contract-module')
const staged = join(stageRoot, LIBRARY)
const generated = join(staged, 'generated')
const jsOut = join(app, 'src', 'contracts', 'generated')

/** The contract files of this app; with --variant, a file in src/contracts-variant replaces the one of the same name. */
function contractFiles(): string[] {
  const main = join(app, 'src', 'contracts')
  const names = readdirSync(main).filter((name) => name.endsWith('.contract.ts')).sort()
  if (names.length === 0) fail(`no *.contract.ts in ${main}`)
  const variants = join(app, 'src', 'contracts-variant')
  return names.map((name) => (variant && existsSync(join(variants, name)) ? join(variants, name) : join(main, name)))
}

function run(command: string[], cwd: string): number {
  const result = spawnSync(command[0]!, command.slice(1), { cwd, stdio: 'inherit' })
  return result.status ?? 1
}

function generate(outputs: { js: string; specs: string; swift: string; kotlin: string }, extra: string[] = []): number {
  const bin = join(source, 'src', 'cli', 'bin.ts')
  return run(
    [process.execPath, bin, 'generate', ...contractFiles(), '--js', outputs.js, '--specs', outputs.specs, '--swift', outputs.swift, '--kotlin', outputs.kotlin, ...extra],
    app,
  )
}

/**
 * Copies the library without its `generated/` placeholder, its tests and build folders. The staged `generated/`
 * folder is the generator's own output from the previous run, with its manifest: it is kept, so the generator can
 * tell its own files from files edited by hand, and remove the files of a contract that is gone. Everything else in
 * the copy is replaced on each run.
 */
function copyLibrary() {
  mkdirSync(staged, { recursive: true })
  for (const name of readdirSync(staged)) {
    if (name !== 'generated') rmSync(join(staged, name), { recursive: true, force: true })
  }
  const skip = new Set(['node_modules', 'generated', 'nitrogen', 'test', 'scripts', '.build', '.swiftpm', 'build', '.gradle', '.kotlin', 'Tests'])
  cpSync(source, staged, {
    recursive: true,
    filter: (path) => {
      const name = path.split('/').pop()!
      return path === source || !skip.has(name)
    },
  })
  // The library's Package.swift names nitro-core as a sibling directory (`../nitro-core`).
  const require = createRequire(join(source, 'package.json'))
  const core = dirname(require.resolve('nitro-core/package.json'))
  const coreLink = join(stageRoot, 'nitro-core')
  if (existsSync(coreLink) || isLink(coreLink)) unlinkSync(coreLink)
  symlinkSync(realpathSync(core), coreLink)
  // The copy resolves its own dependencies (nitro-core, react, the generator's parser) from the library's install,
  // so the app and the library share one React.
  symlinkSync(join(source, 'node_modules'), join(staged, 'node_modules'))
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

/** nitrogen's output for the staged specs, as `nitro-ui prepare` runs it, so the TypeScript half type-checks at once. */
function nitrogen(): number {
  const cli = dirname(createRequire(join(app, 'package.json')).resolve('nitro-ui-cli/package.json'))
  const tool = join(dirname(createRequire(join(cli, 'package.json')).resolve('nitrogen/package.json')), 'bin', 'nitrogen.js')
  rmSync(join(staged, 'nitrogen', 'generated'), { recursive: true, force: true })
  return run([process.execPath, tool, '.', '--out', 'nitrogen/generated'], staged)
}

/** `<app>/node_modules/nitro-ui-brownfield-contract` → the staged copy. */
function link() {
  const modules = join(app, 'node_modules')
  mkdirSync(modules, { recursive: true })
  const target = join(modules, LIBRARY)
  if (existsSync(target) || isLink(target)) rmSync(target, { recursive: true, force: true })
  symlinkSync(relative(modules, staged), target)
}

if (check) {
  if (!existsSync(staged)) fail(`${relative(app, staged)} is missing; run bun run setup`)
  // A root `bun install` links the package back to the workspace source, which holds no contract code.
  const linked = join(app, 'node_modules', LIBRARY)
  if (!existsSync(linked) || realpathSync(linked) !== realpathSync(staged)) fail(`node_modules/${LIBRARY} does not point to ${relative(app, staged)}; run bun run setup`)
  const status = generate({ js: jsOut, specs: join(generated, 'specs'), swift: join(generated, 'swift'), kotlin: join(generated, 'kotlin') }, ['--check'])
  process.exit(status)
}

copyLibrary()
if (generate({ js: jsOut, specs: join(generated, 'specs'), swift: join(generated, 'swift'), kotlin: join(generated, 'kotlin') }) !== 0) fail('the generator refused the contract set')
if (nitrogen() !== 0) fail('nitrogen failed on the staged specs')
link()
console.log(`contracts: ${contractFiles().length} contract files${variant ? ' (variant)' : ''}; module staged at ${relative(app, staged)}`)
