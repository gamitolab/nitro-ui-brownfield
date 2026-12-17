import { beforeEach, describe, expect, test } from 'bun:test'
import { cp, mkdir, mkdtemp, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { engineHash, type EngineSpec, isNativeSource, readFingerprint } from '../src/hash'

// A miniature repository: one workspace package with JS and native sources, one installed (registry) package,
// a React app, and a prepared-tree entry that reaches the packages through symlinks, as `.nitro/native` does.
async function write(path: string, text: string) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
}

async function fixture(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'nuib-hash-'))
  await write(join(root, 'packages/runtime/package.json'), JSON.stringify({ name: 'nitro-ui-runtime', version: '0.0.1' }))
  await write(join(root, 'packages/runtime/src/index.ts'), 'export const a = 1\n')
  await write(join(root, 'packages/runtime/Sources/Runtime/Runtime.swift'), 'public let runtime = 1\n')
  await write(join(root, 'packages/runtime/Sources/RuntimeCxx/runtime.cpp'), 'int runtime() { return 1; }\n')
  await write(join(root, 'packages/runtime/android/src/main/java/Runtime.kt'), 'val runtime = 1\n')
  await write(join(root, 'packages/runtime/android/CMakeLists.txt'), 'add_library(r SHARED)\n')
  await write(join(root, 'node_modules/.bun/hermes@1.0.0/node_modules/hermes/package.json'), JSON.stringify({ name: 'nitro-hermes', version: '1.0.0' }))
  await write(join(root, 'node_modules/.bun/hermes@1.0.0/node_modules/hermes/hermes/vm.cpp'), 'int vm;\n')
  await write(join(root, 'apps/app/package.json'), JSON.stringify({ name: 'app', brownfield: { version: '1.0.0' } }))
  await write(join(root, 'apps/app/src/App.tsx'), 'export const App = () => null\n')
  const prepared = join(root, 'apps/app/.nitro/native/nitro-ui-runtime')
  await mkdir(prepared, { recursive: true })
  await writeFile(join(prepared, 'Package.swift'), `// generated for ${root}/apps/app\nlet path = "${root}/packages/runtime"\n`)
  await symlink(join(root, 'packages/runtime/Sources'), join(prepared, 'Sources'))
  const hermes = join(root, 'apps/app/.nitro/native/nitro-hermes')
  await mkdir(hermes, { recursive: true })
  await symlink(join(root, 'node_modules/.bun/hermes@1.0.0/node_modules/hermes/hermes'), join(hermes, 'hermes'))
  return root
}

function spec(root: string, platform: 'ios' | 'android' = 'ios', settings: Record<string, string> = { minimum: '16.0' }): EngineSpec {
  return {
    platform,
    roots: [
      { label: 'native/nitro-ui-runtime', path: join(root, 'apps/app/.nitro/native/nitro-ui-runtime') },
      { label: 'native/nitro-hermes', path: join(root, 'apps/app/.nitro/native/nitro-hermes') },
      { label: 'package/nitro-ui-runtime', path: join(root, 'packages/runtime') },
    ],
    files: [],
    settings,
    normalize: [root],
  }
}

let root: string
beforeEach(async () => {
  root = await fixture()
})

describe('engine hash', () => {
  test('is a SHA-256 and lists what it hashed', async () => {
    const result = await engineHash(spec(root))
    expect(result.hash).toMatch(/^[0-9a-f]{64}$/)
    const labels = result.inputs.map((input) => input.label)
    expect(labels).toContain('native/nitro-ui-runtime/Sources/RuntimeCxx/runtime.cpp')
    expect(labels).toContain('native/nitro-hermes/hermes: nitro-hermes@1.0.0')
    expect(labels).toContain('setting platform')
    expect(labels).not.toContain('package/nitro-ui-runtime/src/index.ts')
  })

  test('must NOT change when only app or framework JS changes', async () => {
    const before = await engineHash(spec(root))
    await writeFile(join(root, 'apps/app/src/App.tsx'), 'export const App = () => "changed"\n')
    await writeFile(join(root, 'packages/runtime/src/index.ts'), 'export const a = 2\n')
    await writeFile(join(root, 'apps/app/package.json'), JSON.stringify({ name: 'app', brownfield: { version: '2.0.0' } }))
    expect((await engineHash(spec(root))).hash).toBe(before.hash)
  })

  test('must change when a native source changes', async () => {
    const before = await engineHash(spec(root))
    await writeFile(join(root, 'packages/runtime/Sources/RuntimeCxx/runtime.cpp'), 'int runtime() { return 2; }\n')
    expect((await engineHash(spec(root))).hash).not.toBe(before.hash)
  })

  test('must change when a Nitro UI version changes', async () => {
    const before = await engineHash(spec(root))
    await writeFile(join(root, 'packages/runtime/package.json'), JSON.stringify({ name: 'nitro-ui-runtime', version: '0.0.2' }))
    const afterWorkspace = await engineHash(spec(root))
    expect(afterWorkspace.hash).not.toBe(before.hash)
    const installed = join(root, 'node_modules/.bun/hermes@1.0.0/node_modules/hermes/package.json')
    await writeFile(installed, JSON.stringify({ name: 'nitro-hermes', version: '1.0.1' }))
    expect((await engineHash(spec(root))).hash).not.toBe(afterWorkspace.hash)
  })

  test('a version bump counts even when the package is reached only through a prepared symlink', async () => {
    const preparedOnly = { ...spec(root), roots: spec(root).roots.slice(0, 1) }
    const before = await engineHash(preparedOnly)
    expect(before.inputs.map((input) => input.label)).toContain('package nitro-ui-runtime@0.0.1')
    await writeFile(join(root, 'packages/runtime/package.json'), JSON.stringify({ name: 'nitro-ui-runtime', version: '0.0.2' }))
    expect((await engineHash(preparedOnly)).hash).not.toBe(before.hash)
  })

  test('an installed package counts by version, not by its files', async () => {
    const before = await engineHash(spec(root))
    await writeFile(join(root, 'node_modules/.bun/hermes@1.0.0/node_modules/hermes/hermes/vm.cpp'), 'int vm2;\n')
    expect((await engineHash(spec(root))).hash).toBe(before.hash)
  })

  test('changes with a build setting', async () => {
    const before = await engineHash(spec(root))
    expect((await engineHash(spec(root, 'ios', { minimum: '17.0' }))).hash).not.toBe(before.hash)
  })

  test('takes only the platform\'s native files', async () => {
    const ios = await engineHash(spec(root, 'ios'))
    const android = await engineHash(spec(root, 'android'))
    await writeFile(join(root, 'packages/runtime/android/src/main/java/Runtime.kt'), 'val runtime = 2\n')
    expect((await engineHash(spec(root, 'ios'))).hash).toBe(ios.hash)
    expect((await engineHash(spec(root, 'android'))).hash).not.toBe(android.hash)
    await writeFile(join(root, 'packages/runtime/Sources/Runtime/Runtime.swift'), 'public let runtime = 2\n')
    expect((await engineHash(spec(root, 'android'))).hash).not.toBe(ios.hash)
  })

  test('does not depend on where the repository is checked out', async () => {
    const elsewhere = join(await mkdtemp(join(tmpdir(), 'nuib-hash-moved-')), 'repo')
    await cp(root, elsewhere, { recursive: true, verbatimSymlinks: false })
    // Re-point the copied symlinks and generated paths at the copy, as a fresh `prepare` there would.
    const prepared = join(elsewhere, 'apps/app/.nitro/native/nitro-ui-runtime/Package.swift')
    await writeFile(prepared, (await readFile(prepared, 'utf8')).replaceAll(root, elsewhere))
    expect((await engineHash(spec(elsewhere))).hash).toBe((await engineHash(spec(root))).hash)
  })
})

describe('engine hash: the generated code of the contract library (exclude)', () => {
  // The contract library as a workspace package (walked file by file) and as a registry install (name@version), both
  // reached through a prepared symlink as `.nitro/native` reaches a native module. `generated/` is what its generator
  // writes for the app, `nitrogen/generated/` what nitro-ui prepare writes from it: both change with every contract edit.
  async function contractLibrary(base: string): Promise<{ spec: EngineSpec; library: string; exclude: string[] }> {
    const library = join(base, 'nitro-ui-brownfield-contract')
    await write(join(library, 'package.json'), JSON.stringify({ name: 'nitro-ui-brownfield-contract', version: '0.1.1' }))
    await write(join(library, 'ios/Sources/NitroBrownfieldContract/Contracts.swift'), 'public enum Contracts {}\n')
    await write(join(library, 'generated/swift/facade/Shop.swift'), 'public struct Shop {}\n')
    await write(join(library, 'generated/specs/Shop.nitro.ts'), 'export interface Shop {}\n')
    await write(join(library, 'nitrogen/generated/ios/swift/HybridShopSpec.swift'), 'protocol HybridShopSpec {}\n')
    const prepared = join(root, 'apps/app/.nitro/native/nitro-ui-brownfield-contract')
    await symlink(library, prepared)
    const real = await realpath(library)
    return {
      spec: { ...spec(root), roots: [...spec(root).roots, { label: 'native/nitro-ui-brownfield-contract', path: prepared }] },
      library,
      exclude: [join(real, 'generated'), join(real, 'nitrogen', 'generated')],
    }
  }

  async function editGenerated(library: string) {
    await writeFile(join(library, 'generated/swift/facade/Shop.swift'), 'public struct Shop { let edited = 1 }\n')
    await write(join(library, 'generated/swift/facade/Orders.swift'), 'public struct Orders {}\n')
    await writeFile(join(library, 'nitrogen/generated/ios/swift/HybridShopSpec.swift'), 'protocol HybridShopSpec { func edited() }\n')
  }

  test('a workspace package: an edit of its generated code does not move the engine key; its own native source does', async () => {
    const { spec: base, library, exclude } = await contractLibrary(join(root, 'packages'))
    const excluding = { ...base, exclude }
    const before = await engineHash(excluding)
    const labels = before.inputs.map((input) => input.label)
    expect(labels).toContain('native/nitro-ui-brownfield-contract/ios/Sources/NitroBrownfieldContract/Contracts.swift')
    expect(labels.filter((label) => label.includes('/generated/'))).toEqual([])
    const unexcluded = await engineHash(base)
    await editGenerated(library)
    expect((await engineHash(excluding)).hash).toBe(before.hash)
    // Without the exclusion the same edit would change the engine key: this is what the exclusion is for.
    expect((await engineHash(base)).hash).not.toBe(unexcluded.hash)
    await writeFile(join(library, 'ios/Sources/NitroBrownfieldContract/Contracts.swift'), 'public enum Contracts { case edited }\n')
    expect((await engineHash(excluding)).hash).not.toBe(before.hash)
  })

  test('a registry install counts as name@version, with or without the exclusion, whatever its generated code holds', async () => {
    const { spec: base, library, exclude } = await contractLibrary(join(root, 'node_modules/.bun/nitro-ui-brownfield-contract@0.1.1/node_modules'))
    const before = await engineHash(base)
    expect(before.inputs.map((input) => input.label)).toContain('native/nitro-ui-brownfield-contract: nitro-ui-brownfield-contract@0.1.1')
    expect((await engineHash({ ...base, exclude })).hash).toBe(before.hash)
    await editGenerated(library)
    expect((await engineHash(base)).hash).toBe(before.hash)
    expect((await engineHash({ ...base, exclude })).hash).toBe(before.hash)
  })

  test('a spec without exclusions, or with exclusions that match nothing, hashes as before', async () => {
    const before = await engineHash(spec(root))
    expect((await engineHash({ ...spec(root), exclude: [] })).hash).toBe(before.hash)
    expect((await engineHash({ ...spec(root), exclude: [join(root, 'elsewhere/generated')] })).hash).toBe(before.hash)
  })
})

describe('native sources', () => {
  test('include CMake configure templates, which the build turns into headers', () => {
    expect(isNativeSource('third-party/libwebsockets/cmake/lws_config.h.in', 'android')).toBe(true)
    expect(isNativeSource('src/App.tsx', 'android')).toBe(false)
    expect(isNativeSource('ios/Engine.swift', 'android')).toBe(false)
  })
})

describe('framework fingerprint', () => {
  // The id of a real app on Nitro UI 0.2.0. Hermes stores it overlapped with `#eef2ff`: they share its `f`.
  const id = 'f166117e41cb11c33d6938ed994bdb193a50af9c93a098ddc73ebfe70bddc15e'
  const encoder = new TextEncoder()

  /** NitroUIFramework.c as `shermes -emit-c` writes it: every string of the unit NUL-terminated in `s_ascii_pool`. */
  function frameworkSource(strings: string[]): string {
    const literal = (char: string) => (char === "'" ? "'\\x0027'" : char === '\\' ? "'\\x005C'" : char === '\n' ? "'\\x000A'" : `'${char}'`)
    const lines = strings.map((value) => `  ${[...value].map(literal).concat("'\\0'").join(', ')},`)
    return `#include "hermes/VM/static_h.h"\nstatic const char s_ascii_pool[] = {\n${lines.join('\n')}\n};\nstatic const char16_t s_u16_pool[] = {\n};\n`
  }
  const framework = frameworkSource(['id', '#eef2ff', '}', id, 'brownfield', "it's", 'a\\b', 'line\n', 'start'])

  /** The bytecode check: the old reader's regex, kept here only to compare old and new behaviour. */
  function previousReadFingerprint(bytecode: Uint8Array): string {
    const text = new TextDecoder('latin1').decode(bytecode)
    const candidates = new Set(text.match(/(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/g) ?? [])
    if (candidates.size !== 1) throw new Error(`${candidates.size} candidates`)
    return [...candidates][0]!
  }

  test('is the framework id that the bytecode carries, when a hex string ends right before it (real 0.2.0 bytes)', () => {
    // Bytes around the id in that app's .nuib/cache/content/ios/res/main.hbc.
    const bytecode = encoder.encode(`\u0000\u0001exports#eef2ff166117e41cb11c33d6938ed994bdb193a50af9c93a098ddc73ebfe70bddc15e#f5f3fflex\u0000`)
    expect(readFingerprint(bytecode, framework)).toBe(id)
  })

  test('is the framework id that the bytecode carries, when a string starting with hex follows it', () => {
    const bytecode = encoder.encode(`}$_temp$1${id}brownfield\u0000Rebuild the app and its bytecode with the same native framework.`)
    expect(readFingerprint(bytecode, framework)).toBe(id)
  })

  test('reads the framework source as bytes too', () => {
    expect(readFingerprint(encoder.encode(`exports#eef2f${id}#f5f3ff`), encoder.encode(framework))).toBe(id)
  })

  test('fails when the framework carries no id', () => {
    expect(() => readFingerprint(encoder.encode(id), frameworkSource(['id', 'start']))).toThrow('The bytecode carries no framework fingerprint')
  })

  test('fails loudly when the bytecode was built with another framework', () => {
    const other = id.replace('f166', 'e166')
    expect(() => readFingerprint(encoder.encode(`#eef2${other}`), framework)).toThrow(
      `The bytecode does not carry the id of the framework built with it (${id}); rebuild the app and its bytecode with the same native framework`,
    )
  })

  test('fails when more than one framework string could be the id the bytecode carries', () => {
    const second = 'ab56e6fac94f502315924ee627fd9bf69e9c37f9dac4ab10bcefae25d93cb40c'
    expect(() => readFingerprint(encoder.encode(`${id}\u0000${second}`), frameworkSource([id, second]))).toThrow('The bytecode carries 2 candidate framework fingerprints')
  })

  test('does not take a 64-character window of a longer framework string', () => {
    const longer = `${id}ab`
    expect(() => readFingerprint(encoder.encode(longer), frameworkSource([longer]))).toThrow('The bytecode carries no framework fingerprint')
  })

  test('fails when the framework source is not the C that shermes emits', () => {
    expect(() => readFingerprint(encoder.encode(id), `const id = "${id}"`)).toThrow('NitroUIFramework.c has no s_ascii_pool')
  })

  test('returns what the previous reader returned for bytecode it could read (differential)', () => {
    const bytecode = encoder.encode(`\u0000\u0001${id}\u0000Rebuild the app and its bytecode with the same native framework.\u0000`)
    expect(readFingerprint(bytecode, framework)).toBe(previousReadFingerprint(bytecode))
  })
})
