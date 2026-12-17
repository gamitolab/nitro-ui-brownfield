/**
 * The app-facing Swift files type-check in Swift 6 mode against a stub of the fixed runtime
 * (`test/fixtures/runtime-stubs/FixedRuntime.swift`), compiled as the facade module with no C++ interoperability.
 * Needs Xcode's `swiftc` (macOS); elsewhere the test is skipped and says so. The adapters are not compiled here:
 * they need nitrogen's C++ bridge (see test/emit/nitrogen.test.ts for their signatures).
 */
import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { SWIFT } from '../../src/generator/emit/names'
import { goldenBase, PKG, SETS, type SetName } from './helpers'

const hasSwiftc = spawnSync('xcrun', ['--find', 'swiftc'], { encoding: 'utf8' }).status === 0
const stub = join(PKG, 'test', 'fixtures', 'runtime-stubs', 'FixedRuntime.swift')

for (const set of Object.keys(SETS) as SetName[]) {
  test.skipIf(!hasSwiftc)(`${set}: the app-facing Swift type-checks in Swift 6 against the runtime stub`, () => {
    const dir = join(goldenBase(set), 'swift', 'facade')
    const files = readdirSync(dir).map((f) => join(dir, f))
    const result = spawnSync('xcrun', ['swiftc', '-typecheck', '-swift-version', '6', '-package-name', 'contract', '-module-name', SWIFT.facadeModule, stub, ...files], { encoding: 'utf8' })
    expect(`${result.stdout}${result.stderr}`).toBe('')
    expect(result.status).toBe(0)
  }, 120000)
}
