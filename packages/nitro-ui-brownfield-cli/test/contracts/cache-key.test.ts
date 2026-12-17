import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { androidFacadeHit, androidFacadeKey } from '../../src/android'
import { readContract } from '../../src/contract-reader'
import { discoverContracts, readProjectContracts } from '../../src/contracts/generator'
import { emitKotlin, emitSwift } from '../../src/emit'
import { sha256 } from '../../src/hash'
import { iosEngineSettings, iosFacadeKey, iosSliceCache } from '../../src/ios'
import { contractsProject, SHOP_CONTRACT } from './fixture'

/*
 * The cache decision is tested where it is taken, without a native build: the key functions and the decision
 * functions the platform steps call (iosFacadeKey + iosSliceCache, androidFacadeKey + androidFacadeHit), with the
 * real inputs of two runs of one project (its contracts read by the installed generator, its facade emitted by the
 * real emitters). What a completed first run stores is written by hand, at the paths the decision function names.
 */

/** What one run of `nuib package` computes before it builds: the contracts and the generated facade sources. */
async function runInputs(project: string) {
  const found = discoverContracts(project)
  if (found.state !== 'contracts') throw new Error('the fixture has contracts')
  const contracts = await readProjectContracts(project, found.library, found.files)
  const contract = { ...(await readContract(project, 'ShopReact')), channels: contracts.channels }
  return { contracts, swift: emitSwift(contract, 'ShopReact'), kotlin: emitKotlin(contract, 'ShopReact', 'dev.example.shopreact') }
}

const EDITED = SHOP_CONTRACT.replace('translate(key: string): string', 'translate(key: string, locale: string): string')

describe('contract edit, cache hit, old native code with the new bundle', () => {
  test('iOS: after only a contract changed, the second run does not reuse the first run\'s framework binary', async () => {
    const { project } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT })
    const first = await runInputs(project)
    // The framework fingerprint and the compiled NitroUIFramework.c come from the framework's JavaScript, not from the
    // app's: an edit of a contract leaves both as they were, so they are the same in the two runs.
    const cache = { entry: join(await mkdtemp(join(tmpdir(), 'nuib-engine-')), 'engine/ios/abc'), slice: 'simulator' as const, module: 'ShopReact', fingerprint: 'f'.repeat(64), frameworkSourceKey: 'c'.repeat(64) }
    const stored = iosSliceCache({ ...cache, facadeKey: iosFacadeKey(first.swift.text, first.contracts.key) })
    expect(stored.frameworkHit).toBe(false)
    for (const file of [stored.engineMarker, stored.storedInterface, join(stored.frameworkEntry, 'framework.json'), join(stored.frameworkEntry, stored.dsymName, 'Contents/Info.plist')]) {
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, 'written by the first run')
    }
    // The same inputs again: everything is reused, which is what the cache is for.
    expect(iosSliceCache({ ...cache, facadeKey: iosFacadeKey((await runInputs(project)).swift.text, first.contracts.key) }).frameworkHit).toBe(true)

    await writeFile(join(project, 'src/shop.contract.ts'), EDITED)
    const second = await runInputs(project)
    // Only the contract changed: the surfaces' generated Swift is byte for byte the first run's.
    expect(second.swift.text).toBe(first.swift.text)
    expect(second.contracts.channels[0]!.hash).not.toBe(first.contracts.channels[0]!.hash)
    const decision = iosSliceCache({ ...cache, facadeKey: iosFacadeKey(second.swift.text, second.contracts.key) })
    expect({ facadeStored: decision.facadeStored, frameworkHit: decision.frameworkHit }).toEqual({ facadeStored: false, frameworkHit: false })
    expect(decision.frameworkEntry).not.toBe(stored.frameworkEntry)
  }, 60_000)

  test('Android: after only a contract changed, the facade sources of the first run are not taken as this run\'s', async () => {
    const { project } = await contractsProject({ 'src/shop.contract.ts': SHOP_CONTRACT })
    const first = await runInputs(project)
    const moduleSetup = 'the module setup text'
    const sources = join(await mkdtemp(join(tmpdir(), 'nuib-facade-')), 'src')
    await mkdir(dirname(join(sources, first.kotlin.path)), { recursive: true })
    await writeFile(join(sources, first.kotlin.path), first.kotlin.text)
    const marker = androidFacadeKey(first.kotlin, moduleSetup, first.contracts.key)
    expect(await androidFacadeHit(marker, androidFacadeKey(first.kotlin, moduleSetup, first.contracts.key), sources, [first.kotlin])).toBe(true)

    await writeFile(join(project, 'src/shop.contract.ts'), EDITED)
    const second = await runInputs(project)
    expect(second.kotlin.text).toBe(first.kotlin.text)
    expect(await androidFacadeHit(marker, androidFacadeKey(second.kotlin, moduleSetup, second.contracts.key), sources, [second.kotlin])).toBe(false)
  }, 60_000)
})

describe('the facade keys of a project without contracts are what they were', () => {
  test('iOS: the SHA-256 of the generated Swift; Android: of the generated Kotlin and the module setup', () => {
    expect(iosFacadeKey('swift text')).toBe(sha256('swift text'))
    expect(iosFacadeKey('swift text')).toBe('5314a139ae59107823873b6aae5df27fd30b8c8417544d6a6ab2ca054b12a24b')
    expect(androidFacadeKey({ path: 'a/B.kt', text: 'kotlin text' }, 'setup text')).toBe(sha256('a/B.kt\nkotlin text\nmodule setup\nsetup text'))
    expect(androidFacadeKey({ path: 'a/B.kt', text: 'kotlin text' }, 'setup text')).toBe('b249d775912520cdecd7bb72af0b0772d39d86d791827113b83c21fe305eace5')
  })

  test('a contract key changes both keys, and another contract key changes them again', () => {
    expect(iosFacadeKey('swift text', 'k1')).not.toBe(iosFacadeKey('swift text'))
    expect(iosFacadeKey('swift text', 'k1')).not.toBe(iosFacadeKey('swift text', 'k2'))
    expect(androidFacadeKey({ path: 'a/B.kt', text: 't' }, 's', 'k1')).not.toBe(androidFacadeKey({ path: 'a/B.kt', text: 't' }, 's'))
    expect(androidFacadeKey({ path: 'a/B.kt', text: 't' }, 's', 'k1')).not.toBe(androidFacadeKey({ path: 'a/B.kt', text: 't' }, 's', 'k2'))
  })
  test('iOS engine: the contract module compiled in is a setting of its own, absent without contracts', () => {
    const input = { minimum: '16.0', module: 'ShopReact', exportList: true, variant: 'release' as const, toolchain: { xcode: 'Xcode 27.2', swift: '6.4.2' } }
    const without = iosEngineSettings(input)
    expect(iosEngineSettings({ ...input, contracts: false })).toEqual(without)
    expect(Object.keys(without)).not.toContain('contracts')
    expect(iosEngineSettings({ ...input, contracts: true })).toEqual({ ...without, contracts: 'compiled in' })
  })
})
