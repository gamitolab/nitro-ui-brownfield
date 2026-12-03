import { describe, expect, test } from 'bun:test'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_PATCH_SET, EXIT, install, undo, verify, type InstallRunner, type PatchContext } from '../commands'
import { hashFile, loadManifest } from '../manifest'
import { buildTrees, NPM_REGISTRY, type Trees } from '../tarballs'
import { installedCopies } from '../tree'

// Integration suite with the patch set this CLI ships (src/patches/set/), the real `bun install` and the real Nitro
// UI packages from the public npm registry (read-only downloads). Skipped unless NUIB_PATCHES_INTEGRATION=1.
// The scratch app has the dependencies of the create-nitro-ui starter plus the five patched packages as direct
// dependencies, all at exactly the supported version (0.3.0); it leaves out the starter's
// `postinstall: nitro-ui prepare` and its workspaces. The wrong-version app has every package at 0.2.0, a real older
// release, with one patched package as a dev dependency. The reference trees are rebuilt here from the tarballs, checked
// against the hashes the manifest records, with git apply. Scratch directories are kept and printed.

const enabled = process.env.NUIB_PATCHES_INTEGRATION === '1'
const scratch = enabled ? mkdtempSync(join(tmpdir(), 'nuib-patches-real-')) : ''
const cache = join(scratch, 'bun-cache')
if (enabled) console.log(`real patch set integration scratch: ${scratch}`)

const runner: InstallRunner = async (command, cwd) => {
  const child = Bun.spawn(command, { cwd, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, BUN_INSTALL_CACHE_DIR: cache } })
  const [stdout, stderr, status] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { status, output: `${stderr}${stdout}` }
}

async function bunInstall(app: string) {
  const result = await runner([process.execPath, 'install'], app)
  if (result.status !== 0) throw new Error(`bun install failed in ${app}: ${result.output}`)
  return result.output
}

/** Every file of a tree: content hash and permission bits, ignoring Bun's .bun-tag-* marker. */
function tree(dir: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const path of new Bun.Glob('**/*').scanSync({ cwd: dir, dot: true, onlyFiles: true })) {
    if (path.split('/').at(-1)!.startsWith('.bun-tag-')) continue
    result[path] = `${hashFile(join(dir, path))} ${(statSync(join(dir, path)).mode & 0o777).toString(8)}`
  }
  return result
}

const bunTags = (dir: string) => [...new Bun.Glob('.bun-tag-*').scanSync({ cwd: dir, dot: true })]

const SUPPORTED = '0.3.0'
/** A real older release of the same packages, for the wrong-version case. */
const WRONG = '0.2.0'
const NITRO_UI = ['nitro-ui-core', 'nitro-ui-renderer', 'nitro-ui-navigation', 'nitro-ui-glass', 'nitro-ui-cli', 'nitro-ui-bundler', 'nitro-ui-runtime', 'nitro-ui-dev']
const STARTER_DEV = { '@types/react': '19.3.0', typescript: '7.0.2' }
/** What `create-nitro-ui@0.2.0` writes as dependencies (src/cli.ts of its tarball); the other three patched packages
 * come in through nitro-ui-cli. */
const STARTER = ['nitro-ui-core', 'nitro-ui-renderer', 'nitro-ui-navigation', 'nitro-ui-glass', 'nitro-ui-cli']
/** The Nitro UI packages the app lists that are not patched: the refusal moves them too. */
const TRAIN = ['nitro-ui-cli', 'nitro-ui-core', 'nitro-ui-glass']

const sorted = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)))
function appPackageJson(version: string, devNames: string[] = [], names = NITRO_UI) {
  const all = Object.fromEntries(names.map((n) => [n, version]))
  const dependencies = sorted({ ...Object.fromEntries(Object.entries(all).filter(([n]) => !devNames.includes(n))), react: '19.3.0' })
  const devDependencies = sorted({ ...STARTER_DEV, ...Object.fromEntries(devNames.map((n) => [n, version])) })
  return JSON.stringify({ name: 'realapp', private: true, type: 'module', dependencies, devDependencies }, null, 2) + '\n'
}

const KOTLIN = { name: 'nitro-ui-renderer', path: 'android/src/main/java/com/margelo/nitro/renderer/NitroHost.kt' }

describe.skipIf(!enabled)('integration: the shipped Nitro UI 0.3.0 patch set with real bun install', () => {
  let trees: Trees
  const out: string[] = []
  const context = (app: string): PatchContext => ({ app, patchSet: DEFAULT_PATCH_SET, runner, print: (l) => out.push(l) })
  const log = (title: string) => {
    const text = out.join('\n')
    console.log(`--- ${title}\n${text}`)
    out.length = 0
    return text
  }

  async function referenceTrees() {
    if (trees !== undefined) return trees
    const manifest = await loadManifest(DEFAULT_PATCH_SET)
    const targets = manifest.patches.map((p) => ({ name: p.name, version: p.version, patch: join(DEFAULT_PATCH_SET, p.file), expected: p.tarball! }))
    trees = await buildTrees(targets, join(scratch, 'reference'), undefined, (l) => console.log(l))
    return trees
  }

  async function makeApp(name: string, linker: 'hoisted' | 'isolated', version = SUPPORTED, devNames: string[] = [], names = NITRO_UI) {
    const app = join(scratch, name)
    mkdirSync(app, { recursive: true })
    writeFileSync(join(app, 'package.json'), appPackageJson(version, devNames, names))
    writeFileSync(join(app, 'bunfig.toml'), `[install]\nregistry = "${NPM_REGISTRY}/"\nlinker = "${linker}"\n`)
    await bunInstall(app)
    return app
  }

  /** Runs a printed `bun ...` command word for word, with this Bun. */
  async function runPrintedCommand(app: string, command: string) {
    const fix = await runner(command.trim().split(' ').map((w, i) => (i === 0 ? process.execPath : w)), app)
    if (fix.status !== 0) console.log(fix.output)
    expect(fix.status).toBe(0)
  }

  /** After the printed command: one version of each patched package, and install then applies the set. */
  async function installSucceeds(app: string, manifest: Awaited<ReturnType<typeof loadManifest>>, linker: string) {
    const after = manifest.patches.map((e) => `${e.name}: ${[...new Set(installedCopies(app, e.name).map((c) => c.version))].join(' and ')}`)
    console.log(`${linker}: after the printed command:\n  ${after.join('\n  ')}`)
    for (const entry of manifest.patches) expect(installedCopies(app, entry.name).map((c) => c.version)).toEqual(installedCopies(app, entry.name).map(() => SUPPORTED))
    const code = await install(context(app))
    log(`${linker}: install after the printed command`)
    expect(code).toBe(EXIT.ok)
  }

  for (const linker of ['hoisted', 'isolated'] as const) {
    test(
      `${linker}: the create-nitro-ui ${WRONG} starter (five Nitro UI packages at ${WRONG}) is refused; the printed command, run as printed, makes the second install succeed`,
      async () => {
        const manifest = await loadManifest(DEFAULT_PATCH_SET)
        const app = await makeApp(`starter-${linker}-${WRONG}`, linker, WRONG, [], STARTER)
        expect(await install(context(app))).toBe(EXIT.wrongVersion)
        const text = log(`${linker}: install in the ${WRONG} starter`)
        const lines = text.split('\n')
        for (const entry of manifest.patches) expect(lines.some((l) => l.startsWith(`  ${entry.name}: installed ${WRONG}`))).toBe(true)
        const commands = lines.filter((l) => l.trimStart().startsWith('bun '))
        expect(commands).toEqual([`  bun add --exact ${[...manifest.patches.map((e) => e.name), ...TRAIN].map((n) => `${n}@${SUPPORTED}`).join(' ')}`])
        await runPrintedCommand(app, commands[0]!)
        await installSucceeds(app, manifest, linker)
      },
      900_000,
    )

    test(
      `${linker}: install applies all five, trees equal the reference, idempotent, verify, partial on a Kotlin edit, undo to the original bytes`,
      async () => {
        const manifest = await loadManifest(DEFAULT_PATCH_SET)
        expect(manifest.patches.map((p) => p.version)).toEqual(manifest.patches.map(() => SUPPORTED))
        const { pristine, patched } = await referenceTrees()
        const app = await makeApp(`app-${linker}`, linker)
        const packageJson0 = readFileSync(join(app, 'package.json'), 'utf8')
        const lock0 = readFileSync(join(app, 'bun.lock'), 'utf8')
        const copies = () => manifest.patches.flatMap((e) => installedCopies(app, e.name).map((c) => ({ entry: e, ...c })))
        console.log(`${linker}: installed copies:\n${copies().map((c) => `  ${c.entry.name}@${c.version} ${c.dir.slice(app.length + 1)} -> ${realpathSync(c.dir).slice(realpathSync(app).length + 1)}`).join('\n')}`)
        // Before: every copy is the npm original, byte for byte, and bun.lock pins the tarballs the patches were made against.
        for (const c of copies()) {
          expect({ copy: c.dir, version: c.version }).toEqual({ copy: c.dir, version: c.entry.version })
          expect(tree(c.dir)).toEqual(tree(join(pristine, c.entry.name)))
          expect(lock0).toContain(c.entry.tarball!.integrity)
        }

        // Install applies all five.
        expect(await install(context(app))).toBe(EXIT.ok)
        expect(log(`${linker}: install`)).toContain(`nuib patches: Nitro UI ${SUPPORTED} patches installed and verified.`)
        const packageJson1 = readFileSync(join(app, 'package.json'), 'utf8')
        const lock1 = readFileSync(join(app, 'bun.lock'), 'utf8')
        const state1 = readFileSync(join(app, 'patches/nuib/state.json'), 'utf8')
        for (const entry of manifest.patches) expect(packageJson1).toContain(`"${entry.name}@${entry.version}": "patches/nuib/${entry.file}"`)
        for (const c of copies()) {
          // Every file the manifest lists has its expected hash...
          for (const [path, hashes] of Object.entries(c.entry.files)) expect({ path, hash: hashFile(join(c.dir, path)) }).toEqual({ path, hash: hashes.after })
          // ...and the whole tree (content and permission bits) is the reference patched tree.
          expect(tree(c.dir)).toEqual(tree(join(patched, c.entry.name)))
          console.log(`${linker}: ${c.entry.name}: Bun markers ${JSON.stringify(bunTags(c.dir))}`)
        }
        console.log(`${linker}: copies after install:\n${copies().map((c) => `  ${c.entry.name}@${c.version} -> ${realpathSync(c.dir).slice(realpathSync(app).length + 1)}`).join('\n')}`)
        const nodeModules1 = Object.fromEntries(copies().map((c) => [c.dir, tree(c.dir)]))

        // A second install changes nothing.
        expect(await install(context(app))).toBe(EXIT.ok)
        expect(log(`${linker}: install again`)).toBe(`nuib patches: Nitro UI ${SUPPORTED} patches are already installed and verified. Nothing was changed.`)
        expect(readFileSync(join(app, 'package.json'), 'utf8')).toBe(packageJson1)
        expect(readFileSync(join(app, 'bun.lock'), 'utf8')).toBe(lock1)
        expect(readFileSync(join(app, 'patches/nuib/state.json'), 'utf8')).toBe(state1)
        expect(Object.fromEntries(copies().map((c) => [c.dir, tree(c.dir)]))).toEqual(nodeModules1)

        // Verify reports correct and names the tarballs, and no commit.
        expect(await verify(context(app))).toBe(EXIT.ok)
        const verified = log(`${linker}: verify`)
        expect(verified).not.toContain('commit')
        for (const entry of manifest.patches) {
          expect(verified).toContain(`  ${entry.name}@${entry.version}: patched (${Object.keys(entry.files).length} files)`)
          expect(verified).toContain(`  ${entry.name}@${entry.version}: made against the npm tarball ${entry.tarball!.integrity}`)
        }

        // A hand edit of one patched Kotlin file is partial, and the file is named.
        const kotlin = join(app, 'node_modules', KOTLIN.name, KOTLIN.path)
        appendFileSync(kotlin, '// edited by hand\n')
        expect(await verify(context(app))).toBe(EXIT.partial)
        const total = Object.keys(manifest.patches.find((p) => p.name === KOTLIN.name)!.files).length
        expect(log(`${linker}: verify after a hand edit`)).toContain(`  ${KOTLIN.name}@${SUPPORTED}: PARTIAL, 1 of ${total} files differ from the patched content: ${KOTLIN.path}`)
        rmSync(join(app, 'node_modules'), { recursive: true })
        await bunInstall(app)
        expect(await verify(context(app))).toBe(EXIT.ok)
        log(`${linker}: verify after rm -rf node_modules && bun install`)

        // Undo restores package.json and bun.lock byte for byte, and the five trees to the npm originals.
        expect(await undo(context(app))).toBe(EXIT.ok)
        expect(log(`${linker}: undo`)).toContain('nuib patches: package.json is byte-identical to before nuib patches install.')
        expect(readFileSync(join(app, 'package.json'), 'utf8')).toBe(packageJson0)
        expect(readFileSync(join(app, 'bun.lock'), 'utf8')).toBe(lock0)
        expect(existsSync(join(app, 'patches'))).toBe(false)
        for (const c of copies()) expect(tree(c.dir)).toEqual(tree(join(pristine, c.entry.name)))
        console.log(`${linker}: after undo:\n${copies().map((c) => `  ${c.entry.name}@${c.version} -> ${realpathSync(c.dir).slice(realpathSync(app).length + 1)} Bun markers ${JSON.stringify(bunTags(c.dir))}`).join('\n')}`)
        expect(await verify(context(app))).toBe(EXIT.notInstalled)
        log(`${linker}: verify after undo`)
      },
      900_000,
    )

    test(
      `${linker}: with every package at ${WRONG} the install is refused, names all five and prints one command; nothing is written`,
      async () => {
        const manifest = await loadManifest(DEFAULT_PATCH_SET)
        const app = await makeApp(`app-${linker}-${WRONG}`, linker, WRONG, ['nitro-ui-dev'])
        const snapshot = () => ({
          packageJson: readFileSync(join(app, 'package.json'), 'utf8'),
          lock: readFileSync(join(app, 'bun.lock'), 'utf8'),
          patches: existsSync(join(app, 'patches')),
          copies: manifest.patches.flatMap((e) => installedCopies(app, e.name).map((c) => [`${e.name}@${c.version} ${c.dir.slice(app.length + 1)}`, tree(c.dir)])),
        })
        const before = snapshot()
        console.log(`${linker} ${WRONG}: installed copies:\n${before.copies.map(([k]) => `  ${k}`).join('\n')}`)
        expect(await install(context(app))).toBe(EXIT.wrongVersion)
        const text = log(`${linker}: install with every package at ${WRONG}`)
        const lines = text.split('\n')
        expect(lines[0]).toBe(`nuib patches: this release of nuib supports Nitro UI ${SUPPORTED} only. These packages are not at the supported version:`)
        for (const entry of manifest.patches) expect(lines).toContain(`  ${entry.name}: installed ${WRONG}, supported ${SUPPORTED}`)
        const commands = lines.filter((l) => l.trimStart().startsWith('bun '))
        expect(commands).toEqual([`  bun add --exact ${[...manifest.patches.map((e) => e.name), ...TRAIN].map((n) => `${n}@${SUPPORTED}`).join(' ')}`])
        expect(text).toContain(`It also moves ${TRAIN.slice(0, -1).join(', ')} and ${TRAIN.at(-1)}: your app lists them at ${WRONG}`)
        expect(text).toContain('Nothing was changed.')
        expect(snapshot()).toEqual(before)

        // The printed command, run as printed: every Nitro UI package is at the supported version, the dev dependency
        // stays one, and the second install succeeds.
        await runPrintedCommand(app, commands[0]!)
        const pkg = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8'))
        expect(pkg.devDependencies['nitro-ui-dev']).toBe(SUPPORTED)
        expect(pkg.dependencies['nitro-ui-dev']).toBeUndefined()
        for (const name of NITRO_UI.filter((n) => n !== 'nitro-ui-dev')) expect(pkg.dependencies[name]).toBe(SUPPORTED)
        await installSucceeds(app, manifest, linker)
      },
      900_000,
    )
  }
})
