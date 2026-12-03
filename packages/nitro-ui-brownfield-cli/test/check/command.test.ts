import { describe, expect, test } from 'bun:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { EXIT, formatCheckReport, parseCheckArguments, runCheck } from '../../src/commands/check'
import type { TypeCheck } from '../../src/check/types'
import { contractHash } from '../../src/contract'
import { MANIFEST_SCHEMA } from '../../src/manifest'
import { readContract } from '../../src/contract-reader'
import { contractProject } from '../fixture'

const packageJson = (version = '1.0.0') =>
  JSON.stringify({ name: 'shop', brownfield: { name: 'ShopReact', version, android: { minSdk: 26, group: 'dev.example', artifact: 'shop-react' } } })

const SURFACES = `import { registerSurface } from 'nitro-ui-brownfield'
function Points(props: { userId: string; filter?: 'lastMonth' | 'all' }): unknown { return props }
function Cart(): unknown { return null }
registerSurface('Points', Points)
registerSurface('Cart', Cart)
`

const ok = async (): Promise<TypeCheck> => ({ status: 'ok', command: ['tsc'], errors: [] })
const deps = { typeCheck: ok, sources: [], nitroUIVersion: '0.0.1-alpha.17' }

async function shop(version = '1.0.0', source = SURFACES) {
  return contractProject({ 'package.json': packageJson(version), 'src/surfaces.ts': source })
}

/** A previous manifest made from the project's own contract, edited by `edit`. */
async function previousManifest(project: string, edit: (manifest: any) => void = () => {}) {
  const contract = await readContract(project)
  const manifest: any = {
    schema: MANIFEST_SCHEMA,
    artifact: { name: 'ShopReact', version: '1.0.0', variant: 'release' },
    nitroUIVersion: '0.0.1-alpha.17',
    hashes: { contract: contractHash(contract), android: { engine: 'e1', framework: 'f1', facade: 'a1' } },
    contract,
    nativeModules: [],
    platforms: { android: { minSdk: 26, coordinate: 'dev.example:shop-react:1.0.0', package: 'dev.example.shopreact', repository: 'android/maven', aar: 1000, facadeClasses: 1, abis: { 'arm64-v8a': { runtimeLibrary: 500, frameworkObject: 1, frameworkCode: 1, bytecode: 1, libraries: 1 } } } },
    toolchain: {},
  }
  edit(manifest)
  const path = join(project, `previous-${Math.random().toString(36).slice(2)}.json`)
  await writeFile(path, JSON.stringify(manifest))
  return { path, manifest }
}

describe('arguments', () => {
  test('options and help', () => {
    expect(parseCheckArguments(['--against', 'm.json', '--json', '--max-size-increase', '5%', '--manifest', 'out/manifest.json'], '/p')).toEqual({
      project: '/p',
      against: '/p/m.json',
      manifest: '/p/out/manifest.json',
      json: true,
      maxSizeIncrease: { percent: 5 },
    })
    expect(parseCheckArguments(['--help'], '/p')).toBe('help')
    expect(() => parseCheckArguments(['--bogus'], '/p')).toThrow(/Unknown option/)
  })
})

describe('nuib check', () => {
  test('no previous manifest: it says so, every surface is new, the version policy is not checked, exit 0', async () => {
    const project = await shop()
    const report = await runCheck({ project, json: false }, deps)
    expect(report.exitCode).toBe(EXIT.ok)
    expect(report.previous).toBeNull()
    expect(report.diff.status).toBe('no-previous')
    expect(report.diff.changes.map((change) => `${change.kind}:${change.surface}`)).toEqual(['surface-added:Cart', 'surface-added:Points'])
    expect(report.version.status).toBe('skipped')
    expect(report.size.status).toBe('skipped')
    const text = formatCheckReport(report)
    expect(text).toContain('no previous manifest: every surface is new')
    expect(text).toContain('size not compared')
  })

  test('every non-JSON prop is reported with file, line, surface and property, all at once', async () => {
    const project = await shop('1.0.0', `import { registerSurface } from 'nitro-ui-brownfield'
function A(props: { onTap: () => void; when: Date }): unknown { return props }
function B(props: { id: bigint }): unknown { return props }
registerSurface('A', A)
registerSurface('B', B)
`)
    const report = await runCheck({ project, json: false }, deps)
    expect(report.exitCode).toBe(EXIT.contract)
    expect(report.contract.status).toBe('failed')
    expect(report.contract.errors.map(({ file, line, surface, property }) => ({ file, line, surface, property }))).toEqual([
      { file: 'src/surfaces.ts', line: 2, surface: 'A', property: 'onTap' },
      { file: 'src/surfaces.ts', line: 2, surface: 'A', property: 'when' },
      { file: 'src/surfaces.ts', line: 3, surface: 'B', property: 'id' },
    ])
    expect(report.diff.status).toBe('skipped')
    expect(formatCheckReport(report)).toContain('src/surfaces.ts:2:')
  })

  test('a surface named like the artifact fails here, as it fails in nuib package (the entry type takes the name)', async () => {
    const project = await shop('1.0.0', `import { registerSurface } from 'nitro-ui-brownfield'
function Shop(): unknown { return null }
registerSurface('ShopReact', Shop)
`)
    const report = await runCheck({ project, json: false }, deps)
    expect(report.exitCode).toBe(EXIT.contract)
    expect(report.contract.errors.map(({ file, line, surface, message }) => ({ file, line, surface, message }))).toEqual([
      { file: 'src/surfaces.ts', line: 3, surface: 'ShopReact', message: 'the name is taken by the entry type (brownfield.name)' },
    ])
  })

  test('type errors fail with their own exit class; classes add up', async () => {
    const failing = async (): Promise<TypeCheck> => ({ status: 'failed', command: ['tsc'], errors: [{ file: 'src/a.ts', line: 1, column: 1, code: 'TS2322', message: 'Broken.' }] })
    const project = await shop('1.0.0', `import { registerSurface } from 'nitro-ui-brownfield'
function A(props: { onTap: () => void }): unknown { return props }
registerSurface('A', A)
`)
    const report = await runCheck({ project, json: false }, { ...deps, typeCheck: failing })
    expect(report.exitCode).toBe(EXIT.types + EXIT.contract)
    expect(report.failures).toEqual(['types', 'contract'])
    expect(formatCheckReport(report)).toContain('src/a.ts:1:1 TS2322 Broken.')
  })

  test('a breaking change without a major bump fails the version policy', async () => {
    const project = await shop('1.1.0')
    const { path } = await previousManifest(project, (manifest) => manifest.contract.surfaces.push({ name: 'Wizard', props: [] }))
    const report = await runCheck({ project, json: false, against: path }, deps)
    expect(report.diff.changes.map((change) => change.kind)).toEqual(['surface-removed'])
    expect(report.diff.level).toBe('major')
    expect(report.version).toMatchObject({ status: 'failed', proposed: '2.0.0' })
    expect(report.exitCode).toBe(EXIT.version)
  })

  test('an additive change with a minor bump passes and proposes the minor', async () => {
    const project = await shop('1.1.0')
    const { path } = await previousManifest(project, (manifest) => (manifest.contract.surfaces = manifest.contract.surfaces.filter((surface: any) => surface.name !== 'Cart')))
    const report = await runCheck({ project, json: false, against: path }, deps)
    expect(report.diff.level).toBe('minor')
    expect(report.version).toMatchObject({ status: 'ok', proposed: '1.1.0' })
    expect(report.exitCode).toBe(EXIT.ok)
  })

  test('internal only: no contract change, patch proposed', async () => {
    const project = await shop('1.0.1')
    const { path } = await previousManifest(project)
    const report = await runCheck({ project, json: false, against: path }, deps)
    expect(report.diff.changes).toEqual([])
    expect(report.diff.level).toBe('patch')
    expect(report.version).toMatchObject({ status: 'ok', proposed: '1.0.1' })
    expect(formatCheckReport(report)).toContain('no contract change')
  })

  test('engine changed (Nitro UI version): the version follows the contract, with a size notice', async () => {
    const project = await shop('1.0.1')
    const { path } = await previousManifest(project, (manifest) => (manifest.nitroUIVersion = '0.0.1-alpha.16'))
    const report = await runCheck({ project, json: false, against: path }, deps)
    expect(report.engine).toMatchObject({ status: 'changed', basis: 'nitro-ui-version' })
    const notice = 'the engine changed: the version follows the contract, as for any other change; check the size of the binary, which an engine change can move'
    expect(report.engine.notice).toBe(notice)
    expect(formatCheckReport(report)).toContain(`  notice: ${notice}\n`)
    expect(report.version).toMatchObject({ status: 'ok', level: 'patch' })
    expect(report.exitCode).toBe(EXIT.ok)
  })

  test('engine hashes are compared when a packaged manifest exists', async () => {
    const project = await shop('1.0.1')
    const { path } = await previousManifest(project)
    const current = await previousManifest(project, (manifest) => (manifest.hashes.android.engine = 'e2'))
    const report = await runCheck({ project, json: false, against: path, manifest: current.path }, deps)
    expect(report.engine).toMatchObject({ status: 'changed', basis: 'engine-hash' })
    expect(report.engine.details.join('\n')).toContain('android engine e1 → e2')
  })

  test('the default packaged manifest is <project>/.nuib/out/manifest.json; --max-size-increase fails with its own class', async () => {
    const project = await shop('1.0.1')
    const { path } = await previousManifest(project)
    const current = await previousManifest(project, (manifest) => (manifest.platforms.android.abis['arm64-v8a'].runtimeLibrary = 5000))
    await mkdir(join(project, '.nuib/out'), { recursive: true })
    await Bun.write(join(project, '.nuib/out/manifest.json'), Bun.file(current.path))
    const report = await runCheck({ project, json: false, against: path, maxSizeIncrease: { bytes: 1024 } }, deps)
    expect(report.size.status).toBe('failed')
    expect(report.exitCode).toBe(EXIT.size)
    expect(formatCheckReport(report)).toContain('exceeds')
  })

  test('0.x: the report names the bump the diff needs in 0.x terms', async () => {
    const project = await shop('0.1.0')
    const { path } = await previousManifest(project, (manifest) => {
      manifest.artifact.version = '0.1.0'
      manifest.contract.surfaces.push({ name: 'Wizard', props: [] })
    })
    expect(formatCheckReport(await runCheck({ project, json: false, against: path }, deps))).toContain('1 change, needs a major bump (0.x: minor)')
  })

  test('an unreadable default packaged manifest only skips size; an explicit --manifest is an error', async () => {
    const project = await shop('1.0.1')
    const { path } = await previousManifest(project)
    await mkdir(join(project, '.nuib/out'), { recursive: true })
    await writeFile(join(project, '.nuib/out/manifest.json'), '{ not json')
    const report = await runCheck({ project, json: false, against: path }, deps)
    expect(report.exitCode).toBe(EXIT.ok)
    expect(report.size.status).toBe('skipped')
    expect(report.size.notes.join('\n')).toContain('size not checked: ')
    expect(report.size.notes.join('\n')).toContain('is not valid JSON')
    await expect(runCheck({ project, json: false, against: path, manifest: join(project, '.nuib/out/manifest.json') }, deps)).rejects.toThrow(/is not valid JSON/)
  })

  test('a default packaged manifest in another format (other.manifest/1) is refused, not skipped', async () => {
    const project = await shop('1.0.1')
    const { path } = await previousManifest(project)
    const file = join(project, '.nuib/out/manifest.json')
    await mkdir(join(project, '.nuib/out'), { recursive: true })
    await writeFile(file, JSON.stringify({ schema: 'other.manifest/1' }))
    await expect(runCheck({ project, json: false, against: path }, deps)).rejects.toThrow(
      `${file}: unsupported manifest schema other.manifest/1; this nuib reads nuib.manifest/6 only. Package again with this version of nuib: nuib package`,
    )
  })

  test('--against a file that cannot be read is an error, not "no previous manifest"', async () => {
    await expect(runCheck({ project: await shop(), json: false, against: '/nonexistent.json' }, deps)).rejects.toThrow(/cannot be read/)
  })

  test('--json: one JSON document with stable top-level keys', async () => {
    const project = await shop('1.1.0')
    const { path } = await previousManifest(project, (manifest) => manifest.contract.surfaces.push({ name: 'Wizard', props: [] }))
    const report = await runCheck({ project, json: true, against: path }, deps)
    const json = JSON.parse(JSON.stringify(report))
    expect(Object.keys(json)).toEqual(['schema', 'project', 'artifact', 'status', 'exitCode', 'failures', 'types', 'contract', 'previous', 'diff', 'engine', 'version', 'size'])
    expect(json.schema).toBe('nuib.check/1')
    expect(json.status).toBe('failed')
    expect(Object.keys(json.diff)).toEqual(['status', 'level', 'changes', 'notes'])
    expect(Object.keys(json.diff.changes[0])).toEqual(['kind', 'impact', 'surface', 'path', 'detail', 'source'])
    expect(Object.keys(json.contract)).toEqual(['status', 'hash', 'surfaces', 'errors'])
    expect(Object.keys(json.previous)).toEqual(['source', 'name', 'version', 'variant', 'schema'])
  })

  test('--json: list entries carry every key, null when it does not apply', async () => {
    const project = await shop('1.0.1', `import { registerSurface } from 'nitro-ui-brownfield'
function A(props: { onTap: () => void }): unknown { return props }
registerSurface('A', A)
`)
    const failing = async (): Promise<TypeCheck> => ({ status: 'failed', command: ['tsc'], errors: [{ message: 'tsc exited with 2' }] })
    const broken = JSON.parse(JSON.stringify(await runCheck({ project, json: true }, { ...deps, typeCheck: failing })))
    expect(broken.types.errors[0]).toEqual({ file: null, line: null, column: null, code: null, message: 'tsc exited with 2' })
    expect(Object.keys(broken.contract.errors[0])).toEqual(['file', 'line', 'column', 'surface', 'property', 'message'])

    const sized = await shop('1.0.1')
    const { path } = await previousManifest(sized)
    const current = await previousManifest(sized, (manifest) => (manifest.platforms.android.abis = { x86_64: { runtimeLibrary: 1, frameworkObject: 1, frameworkCode: 1, bytecode: 1, libraries: 1 } }))
    const json = JSON.parse(JSON.stringify(await runCheck({ project: sized, json: true, against: path, manifest: current.path }, deps)))
    const added = json.size.entries.find((entry: any) => entry.change === 'added')
    expect(added).toEqual({ platform: 'android', unit: 'x86_64', layer: 'runtimeLibrary', previous: null, current: 1, delta: null, percent: null, change: 'added', shipped: true, exceeds: null })
  })
})
