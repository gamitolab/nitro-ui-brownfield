import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareVersions, mavenMetadata, previousVersion, readIndex, REGISTRY_SCHEMA, registrySource, writeIndex } from '../../src/publish/registry'
import { CONTRACT_SCHEMA } from '../../src/contract'

const config = (version: string) => ({ name: 'ShopReact', version, modules: [] })

async function registryWith(versions: string[]): Promise<string> {
  const registry = await mkdtemp(join(tmpdir(), 'nuib-registry-'))
  await writeIndex(registry, {
    schema: REGISTRY_SCHEMA,
    artifacts: { ShopReact: { versions: versions.map((version) => ({ version, platforms: ['ios'], contract: 'c', published: '2026-11-28T00:00:00.000Z' })) } },
  })
  for (const version of versions) {
    await mkdir(join(registry, 'ShopReact', version), { recursive: true })
    const manifest = {
      schema: 'nuib.manifest/6',
      artifact: { name: 'ShopReact', version, variant: 'release' },
      nitroUIVersion: '0.0.1-alpha.17',
      hashes: { contract: 'c', ios: { engine: 'e', framework: 'f', facade: 'a' } },
      contract: { schema: CONTRACT_SCHEMA, surfaces: [], channels: [] },
      nativeModules: [],
      platforms: { ios: { minimum: '16.0', module: 'ShopReact', swiftPackage: 'ios/ShopReact', slices: {} } },
      toolchain: {},
    }
    await writeFile(join(registry, 'ShopReact', version, 'manifest.json'), JSON.stringify(manifest))
  }
  return registry
}

describe('registry versions', () => {
  test('semantic order, a prerelease before its release', () => {
    expect(['1.10.0', '1.2.0', '2.0.0-beta.1', '2.0.0', '0.9.9'].sort(compareVersions)).toEqual(['0.9.9', '1.2.0', '1.10.0', '2.0.0-beta.1', '2.0.0'])
  })

  test('prerelease identifiers follow SemVer 11.4: numeric ones numerically, below alphanumeric ones, fewer fields first', () => {
    expect(['1.0.0-beta.10', '1.0.0-beta.2', '1.0.0-beta.9', '1.0.0-beta.1'].sort(compareVersions)).toEqual(['1.0.0-beta.1', '1.0.0-beta.2', '1.0.0-beta.9', '1.0.0-beta.10'])
    // The example list of SemVer 11.4.4.
    const semver = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0']
    expect([...semver].reverse().sort(compareVersions)).toEqual(semver)
    expect(compareVersions('1.0.0-beta.10', '1.0.0-beta.9')).toBeGreaterThan(0)
  })

  test('the previous version and maven-metadata.xml order beta.2 before beta.10', () => {
    const versions = ['1.0.0-beta.1', '1.0.0-beta.2', '1.0.0-beta.9', '1.0.0-beta.10']
    expect(previousVersion(versions, '1.0.0-beta.10', false)).toBe('1.0.0-beta.9')
    expect(previousVersion(['1.0.0-beta.10', '1.0.0-beta.11'], '1.0.0-beta.2', false)).toBeUndefined()
    expect(previousVersion(versions, '1.0.0-beta.11', false)).toBe('1.0.0-beta.10')
    const xml = mavenMetadata('dev.example', 'shop-react', versions, new Date('2026-11-28T10:20:30Z'))
    expect(xml).toContain('<latest>1.0.0-beta.10</latest>')
    expect(xml).toContain('      <version>1.0.0-beta.9</version>\n      <version>1.0.0-beta.10</version>')
  })

  test('the previous version is the highest not newer; the same one counts only when asked', () => {
    const versions = ['1.0.0', '1.1.0', '2.0.0']
    expect(previousVersion(versions, '1.2.0', false)).toBe('1.1.0')
    expect(previousVersion(versions, '1.1.0', false)).toBe('1.0.0')
    expect(previousVersion(versions, '1.1.0', true)).toBe('1.1.0')
    expect(previousVersion(versions, '3.0.0', false)).toBe('2.0.0')
    expect(previousVersion(versions, '0.9.0', true)).toBeUndefined()
  })

  test('an empty or missing registry has no versions; a foreign index is refused', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'nuib-registry-'))
    expect(await readIndex(empty)).toEqual({ schema: REGISTRY_SCHEMA, artifacts: {} })
    await writeFile(join(empty, 'registry.json'), '{"schema": "other/1", "artifacts": {}}')
    await expect(readIndex(empty)).rejects.toThrow(`${join(empty, 'registry.json')}: unsupported registry schema other/1; this nuib reads nuib.registry/1 only.`)
    await writeFile(join(empty, 'registry.json'), '{"artifacts": {}}')
    await expect(readIndex(empty)).rejects.toThrow(`${join(empty, 'registry.json')}: unsupported registry schema no schema; this nuib reads nuib.registry/1 only.`)
    await writeFile(join(empty, 'registry.json'), '{"schema": "nuib.registry/1", "artifacts": []}')
    await expect(readIndex(empty)).rejects.toThrow(`${join(empty, 'registry.json')} is not a nuib.registry/1 index: artifacts is missing`)
  })

  test('maven-metadata.xml lists the versions in order, the highest release as release', () => {
    const xml = mavenMetadata('dev.example', 'shop-react', ['1.1.0', '1.0.0', '2.0.0-beta.1'], new Date('2026-11-28T10:20:30Z'))
    expect(xml).toContain('<latest>2.0.0-beta.1</latest>')
    expect(xml).toContain('<release>1.1.0</release>')
    expect(xml).toContain('      <version>1.0.0</version>\n      <version>1.1.0</version>\n      <version>2.0.0-beta.1</version>')
    expect(xml).toContain('<lastUpdated>20261128102030</lastUpdated>')
  })
})

describe('nuib check default source: the last published manifest', () => {
  test('a newer configured version is compared with the highest published one', async () => {
    const registry = await registryWith(['1.0.0', '1.1.0'])
    const found = await registrySource(registry).find('/p', config('1.2.0'))
    expect(found?.manifest.artifact.version).toBe('1.1.0')
    expect(found?.location).toBe(`registry ${registry}: ShopReact 1.1.0`)
  })

  test('once the configured version is published, it is its own previous manifest (what changed since)', async () => {
    const registry = await registryWith(['1.0.0', '1.1.0'])
    expect((await registrySource(registry).find('/p', config('1.1.0')))?.manifest.artifact.version).toBe('1.1.0')
  })

  test('a maintenance version ignores later lines; nothing published below means no previous manifest', async () => {
    const registry = await registryWith(['1.0.0', '2.0.0'])
    expect((await registrySource(registry).find('/p', config('1.0.1')))?.manifest.artifact.version).toBe('1.0.0')
    expect(await registrySource(registry).find('/p', config('0.9.0'))).toBeUndefined()
    expect(await registrySource(await mkdtemp(join(tmpdir(), 'nuib-registry-'))).find('/p', config('1.0.0'))).toBeUndefined()
  })
})
