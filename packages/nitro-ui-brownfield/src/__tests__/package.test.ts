import { beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { build, PACKAGE_ROOT } from '../../scripts/build'

// The packed library, unpacked into a consumer's node_modules and resolved by name, as an app's bundler sees it.
describe('the packed library, resolved the way a consumer resolves it', () => {
  let consumer: string
  let unpacked: string
  let files: string[]

  beforeAll(() => {
    build()
    const scratch = mkdtempSync(join(tmpdir(), 'brownfield-pack-'))
    const pack = spawnSync(process.execPath, ['pm', 'pack', '--ignore-scripts', '--destination', scratch], { cwd: PACKAGE_ROOT, encoding: 'utf8' })
    expect(pack.status).toBe(0)
    const tarball = readdirSync(scratch).find((name) => name.endsWith('.tgz'))!
    consumer = join(scratch, 'consumer')
    unpacked = join(consumer, 'node_modules', 'nitro-ui-brownfield')
    mkdirSync(unpacked, { recursive: true })
    expect(spawnSync('tar', ['-xzf', join(scratch, tarball), '-C', unpacked, '--strip-components', '1']).status).toBe(0)
    files = (readdirSync(unpacked, { recursive: true, withFileTypes: true }) as { isFile(): boolean; parentPath: string; name: string }[])
      .filter((entry) => entry.isFile())
      .map((entry) => relative(unpacked, join(entry.parentPath, entry.name)))
      .sort()
  })

  test('the entry points are compiled; the only TypeScript source shipped is the nitrogen spec', () => {
    const manifest = JSON.parse(readFileSync(join(unpacked, 'package.json'), 'utf8'))
    expect(manifest.exports['.']).toEqual({ types: './dist/index.d.ts', default: './dist/index.js' })
    expect(files).toContain('dist/index.js')
    expect(files).toContain('dist/index.d.ts')
    expect(files.filter((path) => /\.tsx?$/.test(path) && !path.endsWith('.d.ts'))).toEqual(['src/specs/SurfaceRegistry.nitro.ts'])
    expect(files.filter((path) => /(__tests__|\.test\.|\.map$|android\/src\/test\/)/.test(path))).toEqual([])
    expect(files).toEqual(expect.arrayContaining(['nitro.json', 'Package.swift', 'LICENSE', 'nitrogen/generated/shared/javascript/SurfaceRegistry.cjs']))
  })

  test('the emitted modules import each other by file, so any ESM resolver finds them', () => {
    for (const path of files.filter((file) => file.startsWith('dist/') && file.endsWith('.js'))) {
      for (const match of readFileSync(join(unpacked, path), 'utf8').matchAll(/from\s*['"](\.[^'"]*)['"]/g)) expect(match[1]).toEndWith('.js')
    }
  })

  test("Bun's bundler resolves the package by name, its exports and its #nitro/* import map", async () => {
    writeFileSync(join(consumer, 'index.ts'), "import { registerSurface, SURFACE_NAME_PATTERN } from 'nitro-ui-brownfield'\nconsole.log(registerSurface, SURFACE_NAME_PATTERN)\n")
    const result = await Bun.build({
      entrypoints: [join(consumer, 'index.ts')],
      external: ['nitro-core', 'react', 'react/*', 'nitro-ui-renderer', 'nitro-ui-renderer/*', 'nitro-ui-runtime'],
      target: 'browser',
    })
    expect(result.logs.filter((log) => log.level === 'error')).toEqual([])
    expect(result.success).toBe(true)
    const output = await result.outputs[0]!.text()
    // From nitrogen/generated/shared/javascript/SurfaceRegistry.cjs, reached only through `#nitro/SurfaceRegistry`.
    expect(output).toContain('brownfield.SurfaceRegistry')
    expect(output).toContain('function registerSurface')
  })
})
