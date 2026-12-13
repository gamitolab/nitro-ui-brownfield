import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CONTRACT_SCHEMA, type Contract } from '../src/contract'
import { emitKotlin, emitKotlinModuleSetup, emitSwift, GenerateError, kotlinPackage } from '../src/emit'
import { BASE_API_TYPES, kotlinString, swiftString } from '../src/names'
import { typecheckSwift, xcodeTool } from './swift-typecheck'

/**
 * A small contract with every admitted kind: the PointsHistory example of the docs plus a nested object, an
 * array, a number, a required prop after optional ones, and a surface without props.
 */
export const fixture: Contract = {
  schema: CONTRACT_SCHEMA,
  surfaces: [
    {
      name: 'PointsHistory',
      props: [
        { name: 'userId', optional: false, type: { kind: 'string' } },
        { name: 'filter', optional: true, type: { kind: 'enum', name: 'Filter', values: ['lastMonth', 'all'] } },
        {
          name: 'address',
          optional: true,
          type: {
            kind: 'object',
            name: 'Address',
            properties: [
              { name: 'street', optional: false, type: { kind: 'string' } },
              { name: 'zip', optional: true, type: { kind: 'string' } },
            ],
          },
        },
        { name: 'tags', optional: true, type: { kind: 'array', element: { kind: 'string' } } },
        { name: 'levels', optional: true, type: { kind: 'array', element: { kind: 'enum', name: 'Level', values: ['gold', 'silver'] } } },
        { name: 'pageSize', optional: true, type: { kind: 'number' } },
        { name: 'compact', optional: false, type: { kind: 'boolean' } },
      ],
    },
    { name: 'Wizard', props: [] },
  ],
  channels: [],
}

const golden = join(import.meta.dir, 'golden')

/** Compares with the golden file; `UPDATE_GOLDEN=1 bun test` rewrites it (review the diff before committing). */
async function expectGolden(name: string, text: string) {
  const path = join(golden, name)
  if (process.env.UPDATE_GOLDEN === '1' || !existsSync(path)) {
    if (process.env.UPDATE_GOLDEN !== '1') throw new Error(`No golden file ${path}; run UPDATE_GOLDEN=1 bun test and review it.`)
    await writeFile(path, text)
  }
  expect(text).toBe(await readFile(path, 'utf8'))
}

describe('Swift emitter', () => {
  test('golden file for the fixture contract', async () => {
    const file = emitSwift(fixture, 'ShopReact')
    expect(file.path).toBe('ShopReact+Surfaces.swift')
    await expectGolden('ShopReact+Surfaces.swift', file.text)
  })

  test('the factories build the descriptor through the base API and never name the engine', () => {
    const { text } = emitSwift(fixture, 'ShopReact')
    expect(text).toContain('try SurfaceDescriptor(name: name, props: props)')
    expect(text).not.toMatch(/margelo|NitroModules|NitroUI|Hybrid|NitroBrownfieldCore/)
  })

  test('an entry type named after the artifact, with start and the typed catalogue', () => {
    const { text } = emitSwift(fixture, 'HostUI')
    expect(text).toContain('public enum HostUI {')
    expect(text).toContain('@MainActor public static func start(policy: BootPolicy = .lazy)')
    expect(text).toContain('public static let surfaces: [Surface] = Surface.allCases')
  })

  test('escapes Swift keywords used as prop names and enum literals', () => {
    const contract: Contract = {
      ...fixture,
      surfaces: [{ name: 'Settings', props: [{ name: 'default', optional: false, type: { kind: 'enum', name: 'Mode', values: ['default', 'in'] } }] }],
    }
    const { text } = emitSwift(contract, 'ShopReact')
    expect(text).toContain('case `default` = "default"')
    expect(text).toContain('case `in` = "in"')
    expect(text).toContain('props(`default`: Mode)')
    expect(text).toContain('props["default"] = .string(`default`.rawValue)')
  })
})

describe('Kotlin emitter', () => {
  test('golden file for the fixture contract', async () => {
    const file = emitKotlin(fixture, 'ShopReact', 'com.example.shopreact')
    expect(file.path).toBe('com/example/shopreact/ShopReact.kt')
    await expectGolden('ShopReact.kt', file.text)
  })

  test('the factories build the descriptor through the base API and never name the engine', () => {
    const { text } = emitKotlin(fixture, 'ShopReact', 'com.example.shopreact')
    expect(text).toContain('SurfaceDescriptor.create(this.NAME, props(')
    expect(text).not.toMatch(/margelo|NitroModules|NitroUI|Hybrid|com\.facebook/)
  })

  test('the package is the Maven group plus the artifact name in lower case', () => {
    expect(kotlinPackage('dev.nitroui.brownfield.delivery', 'HostUI')).toBe('dev.nitroui.brownfield.delivery.hostui')
  })

  test('escapes Kotlin keywords used as prop names', () => {
    const contract: Contract = { ...fixture, surfaces: [{ name: 'Settings', props: [{ name: 'object', optional: true, type: { kind: 'string' } }] }] }
    const { text } = emitKotlin(contract, 'ShopReact', 'com.example.shopreact')
    expect(text).toContain('`object`: String? = null')
    expect(text).toContain('if (`object` != null) put("object", `object`)')
  })
})

describe('both emitters', () => {
  test('refuse a surface whose type would be named like the entry type', () => {
    const contract: Contract = { ...fixture, surfaces: [{ name: 'ShopReact', props: [] }] }
    expect(() => emitSwift(contract, 'ShopReact')).toThrow(GenerateError)
    expect(() => emitKotlin(contract, 'ShopReact', 'com.example.shopreact')).toThrow(
      'surface "ShopReact": the name is taken by the entry type (brownfield.name)',
    )
  })

  test('are deterministic: the same contract gives the same bytes', () => {
    expect(emitSwift(fixture, 'ShopReact').text).toBe(emitSwift(structuredClone(fixture), 'ShopReact').text)
    expect(emitKotlin(fixture, 'ShopReact', 'p.q').text).toBe(emitKotlin(structuredClone(fixture), 'ShopReact', 'p.q').text)
  })
})

/** Literals that once broke the emitters and the other characters a literal can hold. */
const LITERALS = ['$USD', 'EUR', 'a\bb', 'form\ffeed', 'ctl\u0001', 'tab\there', 'line\nbreak', 'quote"d', 'back\\slash', '\\(x)', '${amount}', 'sep x', 'del\u007fx', 'café 😀']

/** A contract with those literals as enum values and surface names, and prop names the generated bodies also use. */
const edgeContract: Contract = {
  schema: CONTRACT_SCHEMA,
  surfaces: [
    {
      name: 'Pay"ment*/',
      props: [
        { name: 'currency', optional: false, type: { kind: 'enum', name: 'Currency', values: LITERALS } },
        { name: 'name', optional: false, type: { kind: 'string' } },
        { name: 'NAME', optional: true, type: { kind: 'string' } },
        { name: 'descriptor', optional: true, type: { kind: 'string' } },
        { name: 'view', optional: true, type: { kind: 'string' } },
        { name: 'await', optional: true, type: { kind: 'boolean' } },
        { name: 'nested', optional: true, type: { kind: 'object', name: 'Nested', properties: [{ name: 'label', optional: false, type: { kind: 'string' } }, { name: 'name', optional: true, type: { kind: 'string' } }] } },
      ],
    },
    { name: '$Wallet', props: [] },
  ],
  channels: [],
}

describe('string literals', () => {
  test('Swift: quotes, backslashes and control characters escaped; \\u{…} for the rest; no \\b or \\f', () => {
    expect(swiftString('$USD')).toBe('"$USD"')
    expect(swiftString('a\bb')).toBe('"a\\u{8}b"')
    expect(swiftString('form\ffeed')).toBe('"form\\u{c}feed"')
    expect(swiftString('ctl\u0001')).toBe('"ctl\\u{1}"')
    expect(swiftString('tab\tline\nret\r')).toBe('"tab\\tline\\nret\\r"')
    expect(swiftString('quote"d back\\slash \\(x)')).toBe('"quote\\"d back\\\\slash \\\\(x)"')
    expect(swiftString('sep del\u007f')).toBe('"sep\\u{2028}del\\u{7f}"')
    expect(swiftString('é ü 😀')).toBe('"é ü 😀"')
  })

  test('Kotlin: $ escaped (no string template), \\uXXXX for control characters, no \\f', () => {
    expect(kotlinString('$USD')).toBe('"\\$USD"')
    expect(kotlinString('${x}')).toBe('"\\${x}"')
    expect(kotlinString('a\bb')).toBe('"a\\bb"')
    expect(kotlinString('form\ffeed')).toBe('"form\\u000cfeed"')
    expect(kotlinString('ctl\u0001')).toBe('"ctl\\u0001"')
    expect(kotlinString('tab\tline\nret\r')).toBe('"tab\\tline\\nret\\r"')
    expect(kotlinString('quote"d back\\slash')).toBe('"quote\\"d back\\\\slash"')
    expect(kotlinString('sep ')).toBe('"sep\\u2028"')
    expect(kotlinString('é ü 😀')).toBe('"é ü 😀"')
  })

  test('a lone surrogate cannot be written in either language', () => {
    expect(() => swiftString('x\ud800')).toThrow(GenerateError)
    expect(() => kotlinString('x\udc00')).toThrow(GenerateError)
  })

  test('every literal the emitters write goes through the escaper: enum values, surface names, comments', () => {
    const swift = emitSwift(edgeContract, 'ShopReact').text
    expect(swift).toContain('case usd = "$USD"')
    expect(swift).toContain('case aB = "a\\u{8}b"')
    expect(swift).toContain('public static let name = "Pay\\"ment*/"')
    expect(swift).toContain('/// Surface "Pay\\"ment*/".')
    const kotlin = emitKotlin(edgeContract, 'ShopReact', 'com.example.shopreact').text
    expect(kotlin).toContain('USD("\\$USD"),')
    expect(kotlin).toContain('A_B("a\\bb"),')
    expect(kotlin).toContain('FORM_FEED("form\\u000cfeed"),')
    expect(kotlin).toContain('const val NAME: String = "Pay\\"ment*/"')
    expect(kotlin).toContain('WALLET("\\$Wallet"),')
    expect(kotlin).toContain('/** Surface "Pay\\"ment*\\/". */')
    expect(kotlin).not.toMatch(/[^\\]\$[A-Za-z{]/)
  })

  test('a prop named like a generated member does not replace it: Self.name and this.NAME', () => {
    const swift = emitSwift(edgeContract, 'ShopReact').text
    expect(swift).toContain('makeSurfaceDescriptor(Self.name, props(currency: currency, name: name,')
    expect(swift).toContain('SurfaceViewController(descriptor: Self.descriptor(currency: currency,')
    const kotlin = emitKotlin(edgeContract, 'ShopReact', 'com.example.shopreact').text
    expect(kotlin).toContain('SurfaceDescriptor.create(this.NAME, props(currency = currency, name = name, NAME = NAME,')
    expect(kotlin).toContain('SurfaceFragment.newInstance(this.descriptor(currency = currency,')
  })

  // Compiling Swift needs xcrun swiftc and the iOS SDK (macOS with Xcode); the emitter itself is tested above everywhere.
  const swiftc = xcodeTool('swiftc')
  test.skipIf(!swiftc)(`the emitted Swift compiles against the real facade (xcrun swiftc -typecheck): the fixture and the edge cases${swiftc ? '' : ' (skipped: xcrun swiftc is not available, it needs macOS with Xcode)'}`, async () => {
    const results = await typecheckSwift([emitSwift(fixture, 'ShopReact').text, emitSwift(edgeContract, 'ShopReact').text])
    expect(results).toEqual(['', ''])
  }, 120_000)
})

describe('reserved names', () => {
  test('every public type of the Swift facade and the Kotlin base API is reserved', async () => {
    const library = join(import.meta.dir, '../../nitro-ui-brownfield')
    const sources = [
      ...['BrownfieldLog', 'BrownfieldRuntime', 'SurfaceDescriptor', 'SurfaceHosts', 'SurfaceState'].map((name) => join(library, `facade/${name}.swift`)),
      ...['BrownfieldRuntime', 'SurfaceDescriptor', 'SurfaceFragment', 'SurfaceHostView', 'SurfaceState', 'BrownfieldLog'].map((name) =>
        join(library, `android/src/main/java/nitroui/brownfield/${name}.kt`),
      ),
    ]
    const declared = new Set<string>()
    for (const source of sources) {
      const text = await readFile(source, 'utf8')
      const swift = text.matchAll(/^(?:@\w+ )*(?:public|open) (?:final )?(?:class|struct|enum|protocol|typealias) (\w+)/gm)
      const kotlin = text.matchAll(/^(?:sealed |data |enum |abstract |open )*(?:class|interface|object) (\w+)/gm)
      for (const match of [...swift, ...kotlin]) declared.add(match[1]!)
    }
    expect(declared.size).toBeGreaterThan(15)
    expect([...declared].filter((name) => !BASE_API_TYPES.includes(name))).toEqual([])
  })
})

describe('the module setup for an embedded host (Kotlin)', () => {
  test('calls the setup of each known module with the application, in module order, and reports the others', () => {
    const { file, unknown } = emitKotlinModuleSetup([
      { module: 'nitro-mmkv', initializer: 'com.margelo.nitro.storage.StorageModule' },
      { module: 'some-module', initializer: 'com.example.SomeModule' },
      { module: 'nitro-links', initializer: 'com.margelo.nitro.links.LinksModule' },
    ])
    expect(file.path).toBe('nitroui/brownfield/generated/GeneratedModuleSetup.kt')
    expect(file.text).toBe(
      [
        '// Generated by nuib package from the Nitro modules of the project. Do not edit.',
        '// Nitro UI sets these modules up from NitroActivity.onCreate, which an app that embeds surfaces does not have.',
        'package nitroui.brownfield.generated',
        '',
        'import android.app.Application',
        'import androidx.annotation.RestrictTo',
        'import nitroui.brownfield.ModuleSetup',
        '',
        '@RestrictTo(RestrictTo.Scope.LIBRARY)',
        'internal object GeneratedModuleSetup : ModuleSetup {',
        '  override fun initialize(application: Application) {',
        '    // nitro-links (com.margelo.nitro.links.LinksModule)',
        '    com.margelo.nitro.links.HybridLinking.initialize(application)',
        '    // nitro-mmkv (com.margelo.nitro.storage.StorageModule)',
        '    com.margelo.nitro.storage.StorageModule.initialize(application)',
        '  }',
        '}',
        '',
      ].join('\n'),
    )
    expect(unknown).toEqual([{ module: 'some-module', initializer: 'com.example.SomeModule' }])
  })

  test('a project without such modules gets an object that does nothing', () => {
    const { file, unknown } = emitKotlinModuleSetup([])
    expect(file.text).toContain('internal object GeneratedModuleSetup : ModuleSetup {')
    expect(file.text).toContain('    // No module of this project declares an activity initializer.')
    expect(file.text).not.toContain('com.margelo')
    expect(unknown).toEqual([])
  })
})
