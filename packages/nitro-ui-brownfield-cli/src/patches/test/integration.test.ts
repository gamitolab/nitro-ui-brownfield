import { describe, expect, test } from 'bun:test'
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EXIT, install, undo, verify, type InstallRunner, type PatchContext } from '../commands'
import { buildManifest, hashFile, writeManifest } from '../manifest'
import { makePatch } from './fixture'

// Integration suite with the real `bun install` and real packages from the public npm registry (read-only
// downloads): nitro-ui-dev@0.3.0 with a demo patch (edit, new file, deleted file, Package.swift), is-number@7.0.0
// with a one-line demo patch, and kind-of@6.0.3 patched by the "user". Skipped unless NUIB_PATCHES_INTEGRATION=1.
// Scratch directories are kept and printed; nothing is written outside them.

const enabled = process.env.NUIB_PATCHES_INTEGRATION === '1'
const REGISTRY = 'https://registry.npmjs.org'
const scratch = enabled ? mkdtempSync(join(tmpdir(), 'nuib-patches-integration-')) : ''
const cache = join(scratch, 'bun-cache')
if (enabled) console.log(`integration scratch: ${scratch}`)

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

async function fetchPackage(name: string, version: string, into: string) {
  const response = await fetch(`${REGISTRY}/${name}/-/${name}-${version}.tgz`)
  if (!response.ok) throw new Error(`download ${name}@${version}: HTTP ${response.status}`)
  const download = mkdtempSync(join(scratch, 'download-'))
  writeFileSync(join(download, 'package.tgz'), new Uint8Array(await response.arrayBuffer()))
  const tar = Bun.spawnSync(['tar', '-xzf', join(download, 'package.tgz'), '-C', download])
  if (tar.exitCode !== 0) throw new Error(`tar ${name}: ${tar.stderr.toString()}`)
  mkdirSync(join(into, '..'), { recursive: true })
  cpSync(join(download, 'package'), into, { recursive: true })
}

/** Every file of a tree, hashed, ignoring Bun's .bun-tag-* marker. */
function treeHashes(dir: string): Record<string, string | null> {
  const result: Record<string, string | null> = {}
  for (const path of new Bun.Glob('**/*').scanSync({ cwd: dir, dot: true, onlyFiles: true })) {
    if (!path.split('/').at(-1)!.startsWith('.bun-tag-')) result[path] = hashFile(join(dir, path))
  }
  return result
}

const bunfig = `[install]\nregistry = "${REGISTRY}/"\n`
const appPackageJson = (nitroUiDev: string) =>
  `{\n  "name": "integration-app",\n  "private": true,\n  "dependencies": {\n    "is-number": "7.0.0",\n    "kind-of": "6.0.3",\n    "nitro-ui-dev": "${nitroUiDev}"\n  },\n  "patchedDependencies": {\n    "kind-of@6.0.3": "patches/kind-of@6.0.3.patch"\n  }\n}\n`

describe.skipIf(!enabled)('integration: real bun install with nitro-ui-dev@0.3.0', () => {
  const pristine = join(scratch, 'pristine')
  const patched = join(scratch, 'patched')
  const patchSet = join(scratch, 'set')
  const out: string[] = []
  const context = (app: string, extra: Partial<PatchContext> = {}): PatchContext => ({ app, patchSet, runner, print: (l) => out.push(l), ...extra })
  const log = (title: string) => {
    console.log(`--- ${title}\n${out.join('\n')}`)
    const text = out.join('\n')
    out.length = 0
    return text
  }

  async function makeApp(name: string, nitroUiDev: string, linker?: 'isolated') {
    const app = join(scratch, name)
    mkdirSync(join(app, 'patches'), { recursive: true })
    writeFileSync(join(app, 'package.json'), appPackageJson(nitroUiDev))
    writeFileSync(join(app, 'bunfig.toml'), bunfig + (linker ? `linker = "${linker}"\n` : ''))
    writeFileSync(join(app, 'patches/kind-of@6.0.3.patch'), readFileSync(join(scratch, 'user/kind-of@6.0.3.patch')))
    await bunInstall(app)
    return app
  }

  test(
    'apply, idempotence, partial state, prepare hint, undo to the original bytes, user patch kept',
    async () => {
      for (const [name, version] of [['nitro-ui-dev', '0.3.0'], ['is-number', '7.0.0'], ['kind-of', '6.0.3']] as const) {
        await fetchPackage(name, version, join(pristine, name))
        cpSync(join(pristine, name), join(patched, name), { recursive: true })
      }
      appendFileSync(join(patched, 'nitro-ui-dev/Package.swift'), '// nuib integration demo patch\n')
      appendFileSync(join(patched, 'nitro-ui-dev/Sources/NitroUIDev/DevMenu.swift'), '// nuib integration demo patch\n')
      writeFileSync(join(patched, 'nitro-ui-dev/Sources/NitroUIDev/NuibDemo.swift'), 'let nuibDemo = true\n')
      rmSync(join(patched, 'nitro-ui-dev/Sources/NitroUIDev/ReloadGlowView.swift'))
      appendFileSync(join(patched, 'is-number/index.js'), '// nuib integration demo patch\n')
      appendFileSync(join(patched, 'kind-of/index.js'), '// the user own patch\n')
      mkdirSync(patchSet, { recursive: true })
      mkdirSync(join(scratch, 'user'), { recursive: true })
      for (const name of ['nitro-ui-dev', 'is-number']) {
        const version = JSON.parse(readFileSync(join(pristine, name, 'package.json'), 'utf8')).version
        writeFileSync(join(patchSet, `${name}@${version}.patch`), makePatch(join(pristine, name), join(patched, name), scratch))
      }
      writeFileSync(join(scratch, 'user/kind-of@6.0.3.patch'), makePatch(join(pristine, 'kind-of'), join(patched, 'kind-of'), scratch))
      const manifestPristine = join(scratch, 'manifest-pristine')
      const manifestPatched = join(scratch, 'manifest-patched')
      for (const name of ['nitro-ui-dev', 'is-number']) {
        cpSync(join(pristine, name), join(manifestPristine, name), { recursive: true })
        cpSync(join(patched, name), join(manifestPatched, name), { recursive: true })
      }
      await writeManifest(join(patchSet, 'manifest.json'), await buildManifest({ patches: patchSet, pristine: manifestPristine, patched: manifestPatched, label: 'Nitro UI 0.3.0 (integration demo)' }))

      const app = await makeApp('app', '0.3.0')
      const packageJson0 = readFileSync(join(app, 'package.json'), 'utf8')
      const lock0 = readFileSync(join(app, 'bun.lock'), 'utf8')
      expect(readFileSync(join(app, 'node_modules/kind-of/index.js'), 'utf8')).toEndWith('// the user own patch\n')

      // Apply.
      expect(await install(context(app))).toBe(EXIT.ok)
      expect(log('install')).toContain('Nitro UI 0.3.0 (integration demo) patches installed and verified.')
      expect(treeHashes(join(app, 'node_modules/nitro-ui-dev'))).toEqual(treeHashes(join(patched, 'nitro-ui-dev')))
      expect(treeHashes(join(app, 'node_modules/is-number'))).toEqual(treeHashes(join(patched, 'is-number')))
      const packageJson1 = readFileSync(join(app, 'package.json'), 'utf8')
      const lock1 = readFileSync(join(app, 'bun.lock'), 'utf8')
      expect(packageJson1).toContain('"kind-of@6.0.3": "patches/kind-of@6.0.3.patch",\n    "is-number@7.0.0": "patches/nuib/is-number@7.0.0.patch",\n    "nitro-ui-dev@0.3.0": "patches/nuib/nitro-ui-dev@0.3.0.patch"\n')

      // Idempotence.
      expect(await install(context(app))).toBe(EXIT.ok)
      expect(log('install again')).toBe('nuib patches: Nitro UI 0.3.0 (integration demo) patches are already installed and verified. Nothing was changed.')
      expect(readFileSync(join(app, 'package.json'), 'utf8')).toBe(packageJson1)
      expect(readFileSync(join(app, 'bun.lock'), 'utf8')).toBe(lock1)
      expect(await verify(context(app))).toBe(EXIT.ok)
      log('verify')

      // Partial state: one patched file edited in node_modules (bun install does not heal it).
      writeFileSync(join(app, 'node_modules/nitro-ui-dev/Sources/NitroUIDev/NuibDemo.swift'), 'edited\n')
      await bunInstall(app)
      expect(await verify(context(app))).toBe(EXIT.partial)
      expect(log('verify after a hand edit + bun install')).toContain('nitro-ui-dev@0.3.0: PARTIAL, 1 of 4 files differ from the patched content: Sources/NitroUIDev/NuibDemo.swift')
      rmSync(join(app, 'node_modules'), { recursive: true })
      await bunInstall(app)
      expect(await verify(context(app))).toBe(EXIT.ok)
      log('verify after rm -rf node_modules && bun install')

      // Prepare hint: a Package.swift copied by nitro-ui prepare before the patches is stale.
      mkdirSync(join(app, '.nitro/native/nitro-ui-dev'), { recursive: true })
      cpSync(join(pristine, 'nitro-ui-dev/Package.swift'), join(app, '.nitro/native/nitro-ui-dev/Package.swift'))
      expect(await verify(context(app))).toBe(EXIT.prepareNeeded)
      expect(log('verify with a stale .nitro copy')).toContain('.nitro/native/nitro-ui-dev/Package.swift is older than the installed patches. Run: nitro-ui prepare --clean')
      rmSync(join(app, '.nitro'), { recursive: true })

      // Undo.
      expect(await undo(context(app))).toBe(EXIT.ok)
      expect(log('undo')).toContain('nuib patches: package.json is byte-identical to before nuib patches install.')
      expect(readFileSync(join(app, 'package.json'), 'utf8')).toBe(packageJson0)
      expect(readFileSync(join(app, 'bun.lock'), 'utf8')).toBe(lock0)
      expect(existsSync(join(app, 'patches/nuib'))).toBe(false)
      expect(readFileSync(join(app, 'patches/kind-of@6.0.3.patch'), 'utf8')).toBe(readFileSync(join(scratch, 'user/kind-of@6.0.3.patch'), 'utf8'))
      expect(treeHashes(join(app, 'node_modules/nitro-ui-dev'))).toEqual(treeHashes(join(pristine, 'nitro-ui-dev')))
      expect(treeHashes(join(app, 'node_modules/is-number'))).toEqual(treeHashes(join(pristine, 'is-number')))
      expect(readFileSync(join(app, 'node_modules/kind-of/index.js'), 'utf8')).toEndWith('// the user own patch\n')
      expect(await undo(context(app))).toBe(EXIT.ok)
      expect(log('undo again')).toBe('nuib patches: nothing to undo: no Nitro UI 0.3.0 (integration demo) patches from nuib are installed.')
      expect(await verify(context(app))).toBe(EXIT.notInstalled)
      log('verify after undo')
    },
    300_000,
  )

  test(
    'wrong version: nitro-ui-dev 0.2.0 installed is refused and nothing is written',
    async () => {
      const app = await makeApp('app-0.2.0', '0.2.0')
      const packageJson = readFileSync(join(app, 'package.json'), 'utf8')
      const lock = readFileSync(join(app, 'bun.lock'), 'utf8')
      expect(await install(context(app))).toBe(EXIT.wrongVersion)
      expect(log('install with nitro-ui-dev 0.2.0')).toBe(
        [
          'nuib patches: this release of nuib supports Nitro UI 0.3.0 (integration demo) only. These packages are not at the supported version:',
          '  nitro-ui-dev: installed 0.2.0, supported 0.3.0',
          'Nothing was changed. Install the supported versions with this one command (a dev dependency stays a dev dependency):',
          '  bun add --exact nitro-ui-dev@0.3.0',
          'then run: nuib patches install',
        ].join('\n'),
      )
      expect(readFileSync(join(app, 'package.json'), 'utf8')).toBe(packageJson)
      expect(readFileSync(join(app, 'bun.lock'), 'utf8')).toBe(lock)
      expect(existsSync(join(app, 'patches/nuib'))).toBe(false)

      // The fix command the message prints works: after it, install succeeds.
      const fix = await runner([process.execPath, 'add', '--exact', 'nitro-ui-dev@0.3.0'], app)
      expect(fix.status).toBe(0)
      expect(await install(context(app))).toBe(EXIT.ok)
      expect(log('install after the printed fix command')).toContain('Nitro UI 0.3.0 (integration demo) patches installed and verified.')
    },
    300_000,
  )

  test(
    'isolated linker: apply, verify, undo',
    async () => {
      const app = await makeApp('app-isolated', '0.3.0', 'isolated')
      const packageJson0 = readFileSync(join(app, 'package.json'), 'utf8')
      expect(await install(context(app))).toBe(EXIT.ok)
      expect(await verify(context(app))).toBe(EXIT.ok)
      log('isolated: install + verify')
      expect(treeHashes(join(app, 'node_modules/nitro-ui-dev'))).toEqual(treeHashes(join(patched, 'nitro-ui-dev')))
      expect(await undo(context(app))).toBe(EXIT.ok)
      log('isolated: undo')
      expect(readFileSync(join(app, 'package.json'), 'utf8')).toBe(packageJson0)
      expect(treeHashes(join(app, 'node_modules/nitro-ui-dev'))).toEqual(treeHashes(join(pristine, 'nitro-ui-dev')))
    },
    300_000,
  )
})
