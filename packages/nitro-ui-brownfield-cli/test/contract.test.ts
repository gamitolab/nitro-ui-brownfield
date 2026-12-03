import { describe, expect, test } from 'bun:test'
import { CONTRACT_SCHEMA, type Contract, contractHash } from '../src/contract'
import { ContractError, readContract } from '../src/contract-reader'
import { contractProject, surface } from './fixture'

async function propsOf(propsType: string, preamble = '') {
  const contract = await readContract(await contractProject(surface('Sample', propsType, preamble)))
  return contract.surfaces[0]!.props
}

async function rejection(files: Record<string, string>): Promise<string> {
  try {
    await readContract(await contractProject(files))
  } catch (error) {
    expect(error).toBeInstanceOf(ContractError)
    return (error as Error).message
  }
  throw new Error('the contract was accepted')
}

describe('contract reader: what it finds', () => {
  test('every registerSurface call, sorted by name, with its props in declaration order', async () => {
    const project = await contractProject({
      'src/surfaces.ts': `import { registerSurface } from 'nitro-ui-brownfield'
import { Profile } from './profile'
function Wizard(): unknown { return null }
registerSurface('Wizard', Wizard)
registerSurface('Profile', Profile)
`,
      'src/profile.ts': 'export function Profile(props: { userName: string; age: number }): unknown { return props }\n',
    })
    const contract = await readContract(project)
    expect(contract).toEqual({
      schema: CONTRACT_SCHEMA,
      surfaces: [
        {
          name: 'Profile',
          props: [
            { name: 'userName', optional: false, type: { kind: 'string' } },
            { name: 'age', optional: false, type: { kind: 'number' } },
          ],
        },
        { name: 'Wizard', props: [] },
      ],
      channels: [],
    })
  })

  test('the explicit type argument wins over the component props', async () => {
    const project = await contractProject({
      'src/surfaces.ts': `import { registerSurface } from 'nitro-ui-brownfield'
export interface PointsHistoryProps {
  userId: string
  filter?: 'lastMonth' | 'all'
}
function PointsHistory(props: object): unknown { return props }
registerSurface<PointsHistoryProps>('PointsHistory', PointsHistory as never)
`,
    })
    expect((await readContract(project)).surfaces).toEqual([
      {
        name: 'PointsHistory',
        props: [
          { name: 'userId', optional: false, type: { kind: 'string' } },
          { name: 'filter', optional: true, type: { kind: 'enum', name: 'Filter', values: ['lastMonth', 'all'] } },
        ],
      },
    ])
  })

  test('ignores a function of the same name that is not the library one, and the files of dependencies', async () => {
    const project = await contractProject({
      'src/surfaces.ts': `import { registerSurface } from 'nitro-ui-brownfield'
function registerOther(name: string, c: unknown) {}
const local = { registerSurface: (name: string, c: unknown) => {} }
local.registerSurface('NotASurface', null)
registerOther('AlsoNot', null)
function Cart(props: { label: string }): unknown { return props }
registerSurface('Cart', Cart)
`,
      'node_modules/dep/index.ts': "import { registerSurface } from 'nitro-ui-brownfield'\nregisterSurface('FromDependency', () => null)\n",
    })
    expect((await readContract(project)).surfaces.map((s) => s.name)).toEqual(['Cart'])
  })
})

describe('contract reader: admitted types', () => {
  test('string, number and boolean', async () => {
    expect(await propsOf('{ a: string; b: number; c: boolean }')).toEqual([
      { name: 'a', optional: false, type: { kind: 'string' } },
      { name: 'b', optional: false, type: { kind: 'number' } },
      { name: 'c', optional: false, type: { kind: 'boolean' } },
    ])
  })

  test('optional properties, including `T | undefined`, and optional booleans', async () => {
    expect(await propsOf('{ a?: string; b: number | undefined; c?: boolean }')).toEqual([
      { name: 'a', optional: true, type: { kind: 'string' } },
      { name: 'b', optional: true, type: { kind: 'number' } },
      { name: 'c', optional: true, type: { kind: 'boolean' } },
    ])
  })

  test('a union of string literals is an enum named after its alias, or after the property', async () => {
    expect(await propsOf("{ mode: Mode; size?: 'small' | 'large' }", "type Mode = 'light' | 'dark'")).toEqual([
      { name: 'mode', optional: false, type: { kind: 'enum', name: 'Mode', values: ['light', 'dark'] } },
      { name: 'size', optional: true, type: { kind: 'enum', name: 'Size', values: ['small', 'large'] } },
    ])
  })

  test('a single string literal is an enum with one value', async () => {
    expect(await propsOf("{ kind: 'only' }")).toEqual([{ name: 'kind', optional: false, type: { kind: 'enum', name: 'Kind', values: ['only'] } }])
  })

  test('nested objects, named after their interface or after the property', async () => {
    expect(await propsOf('{ address: Address; meta?: { tag: string } }', 'interface Address { street: string; zip?: string }')).toEqual([
      {
        name: 'address',
        optional: false,
        type: {
          kind: 'object',
          name: 'Address',
          properties: [
            { name: 'street', optional: false, type: { kind: 'string' } },
            { name: 'zip', optional: true, type: { kind: 'string' } },
          ],
        },
      },
      { name: 'meta', optional: true, type: { kind: 'object', name: 'Meta', properties: [{ name: 'tag', optional: false, type: { kind: 'string' } }] } },
    ])
  })

  test('arrays of admitted types, `T[]` and `Array<T>`, also of objects and enums', async () => {
    expect(await propsOf("{ tags: string[]; scores: Array<number>; items: Item[]; levels: ('a' | 'b')[] }", 'interface Item { id: string }')).toEqual([
      { name: 'tags', optional: false, type: { kind: 'array', element: { kind: 'string' } } },
      { name: 'scores', optional: false, type: { kind: 'array', element: { kind: 'number' } } },
      { name: 'items', optional: false, type: { kind: 'array', element: { kind: 'object', name: 'Item', properties: [{ name: 'id', optional: false, type: { kind: 'string' } }] } } },
      { name: 'levels', optional: false, type: { kind: 'array', element: { kind: 'enum', name: 'Levels', values: ['a', 'b'] } } },
    ])
  })

  test('readonly properties and readonly arrays', async () => {
    expect(await propsOf('{ readonly ids: readonly string[] }')).toEqual([
      { name: 'ids', optional: false, type: { kind: 'array', element: { kind: 'string' } } },
    ])
  })
})

describe('contract reader: rejections name the surface, the property and the location', () => {
  const cases: [string, string, string, string][] = [
    ['a function', '{ onPress: () => void }', '', 'property "onPress": a function'],
    ['a Date', '{ when: Date }', '', 'property "when": Date is a built-in type'],
    ['a class instance', '{ owner: Owner }', 'class Owner { name = "" }', 'property "owner": a class instance (Owner)'],
    ['a union that is not only string literals', '{ id: string | number }', '', 'property "id": a union that is not only string literals'],
    ['a union of number literals', '{ level: 1 | 2 }', '', 'property "level": a union that is not only string literals'],
    ['null', '{ name: string | null }', '', 'property "name": null is not admitted; make the property optional instead'],
    ['any', '{ data: any }', '', 'property "data": the type could not be resolved (any)'],
    ['unknown', '{ data: unknown }', '', 'property "data": the type could not be resolved (unknown)'],
    ['an unresolvable import', '{ data: Missing }', "import type { Missing } from './missing'", 'property "data": the type could not be resolved (any)'],
    ['a map', '{ counts: Record<string, number> }', '', 'property "counts": an object with an index signature (a map)'],
    ['a tuple', '{ pair: [string, string] }', '', 'property "pair": a tuple'],
    ['a nested function', '{ item: { label: string; run(): void } }', '', 'property "item.run": a function'],
    ['a function inside an array', '{ handlers: (() => void)[] }', '', 'property "handlers[]": a function'],
    ['a recursive type', '{ node: Node }', 'interface Node { children: Node[] }', 'property "node.children[]": a recursive type (Node)'],
    ['a bigint', '{ big: bigint }', '', 'property "big": bigint is not admitted'],
  ]
  for (const [title, propsType, preamble, message] of cases) {
    test(title, async () => {
      const text = await rejection(surface('Sample', propsType, preamble))
      expect(text).toContain(`surface "Sample", ${message}`)
      // The location of the offending property: src/surfaces.ts, line 3 holds the component's props type.
      expect(text).toMatch(/src\/surfaces\.ts:\d+:\d+: surface "Sample"/)
    })
  }

  test('the location is the property declaration', async () => {
    const text = await rejection({
      'src/surfaces.ts': `import { registerSurface } from 'nitro-ui-brownfield'
interface Props {
  title: string
  onPress: () => void
}
function Button(props: Props): unknown { return props }
registerSurface('Button', Button)
`,
    })
    expect(text).toContain('src/surfaces.ts:4:3: surface "Button", property "onPress": a function')
  })

  test('reports every problem, not only the first', async () => {
    const text = await rejection(surface('Sample', '{ a: () => void; b: Date }'))
    expect(text).toContain('property "a": a function')
    expect(text).toContain('property "b": Date is a built-in type')
  })

  test('a surface name that is not a string literal', async () => {
    const text = await rejection({
      'src/surfaces.ts': `import { registerSurface } from 'nitro-ui-brownfield'
const name = 'Dynamic' + Math.random()
registerSurface(name, () => null)
`,
    })
    expect(text).toContain('src/surfaces.ts:3:17: the surface name must be a string literal')
  })

  test('the same surface registered twice', async () => {
    const text = await rejection({
      'src/surfaces.ts': `import { registerSurface } from 'nitro-ui-brownfield'
registerSurface('Cart', () => null)
registerSurface('Cart', () => null)
`,
    })
    expect(text).toContain('src/surfaces.ts:3:1: surface "Cart" is registered twice (first at src/surfaces.ts:2:1)')
  })

  test('props that are not an object', async () => {
    const text = await rejection(surface('Sample', 'string'))
    expect(text).toContain('surface "Sample": its props must be an object type, got string')
  })

  test('two different nested types with the same name in one surface', async () => {
    const clash = await rejection(surface('Sample', '{ item: { x: string }; other: Item }', 'interface Item { y: number }'))
    expect(clash).toContain('surface "Sample", property "other": the type name "Item" is already used by a different type in this surface')
  })

  test('the same named type used twice is one type', async () => {
    const props = await propsOf('{ home: Address; work?: Address }', 'interface Address { street: string }')
    expect(props.map((prop) => prop.type)).toEqual([
      { kind: 'object', name: 'Address', properties: [{ name: 'street', optional: false, type: { kind: 'string' } }] },
      { kind: 'object', name: 'Address', properties: [{ name: 'street', optional: false, type: { kind: 'string' } }] },
    ])
  })

  test('identifiers that cannot be generated', async () => {
    expect(await rejection(surface('Sample', "{ 'user-id': string }"))).toContain('property "user-id": not an identifier')
    expect(await rejection(surface('Sample', "{ mode: '' | 'a' }"))).toContain('property "mode": the literal "" has no identifier')
    expect(await rejection(surface('Sample', "{ mode: 'last-month' | 'lastMonth' }"))).toContain(
      'property "mode": the literals "last-month" and "lastMonth" give the same case name',
    )
    expect(await rejection(surface('SurfaceState', '{ a: string }'))).toContain('surface "SurfaceState": the name is taken by the base API')
    expect(await rejection(surface('Data', '{ a: string }'))).toContain('surface "Data": the name is taken by a standard type')
    expect(await rejection(surface('Sample', '{ context: string }'))).toContain('property "context": reserved (the Kotlin view factory takes a context parameter)')
  })

  test('names the emitters cannot write are refused with their location', async () => {
    const cases: [string, string, string, string][] = [
      ['{ _: string }', '', 'property "_"', "'_' discards a value in Swift"],
      ['{ item: { _: string } }', '', 'property "item._"', "'_' discards a value in Swift"],
      ['{ props: string }', '', 'property "props"', 'the generated props() builds a local variable of that name'],
      ['{ buildMap: string }', '', 'property "buildMap"', 'the Kotlin factories call buildMap'],
      ['{ put: string }', '', 'property "put"', 'the Kotlin factories call put'],
      ['{ makeSurfaceDescriptor: string }', '', 'property "makeSurfaceDescriptor"', 'the Swift factories call makeSurfaceDescriptor'],
      ['{ SurfaceViewController: string }', '', 'property "SurfaceViewController"', 'the name of a base API type'],
      ['{ nest: Nest }', 'interface Nest { self: boolean }', 'property "nest.self"', 'the Swift initializer assigns self.<name>'],
      ['{ nest: Nest }', 'interface Nest { surfaceValue?: string }', 'property "nest.surfaceValue"', 'the generated Swift member surfaceValue'],
      ['{ nest: Nest }', 'interface Nest { toJson?: string }', 'property "nest.toJson"', 'the generated Kotlin member toJson'],
      ['{ nest: Nest }', 'interface Nest { init: string }', 'property "nest.init"', 'the Swift initializer'],
      ['{ nest: Nest }', 'interface Nest { Type: string }', 'property "nest.Type"', 'a Swift type member cannot be named Type'],
      ['{ nest: Nest }', 'interface Nest { object: string }', 'property "nest.object"', 'the generated surfaceValue builds a local variable of that name'],
      ['{ nest: Nest }', 'interface Nest { size: number }', 'property "nest.size"', "the Kotlin toJson() would read the map's size"],
      ['{ mode: Type }', "type Type = 'a' | 'b'", 'property "mode"', 'the type name "Type": the name is taken by a standard type'],
      ['{ mode: Self }', "type Self = 'a' | 'b'", 'property "mode"', 'the type name "Self": the name is taken by a standard type'],
    ]
    for (const [props, preamble, property, message] of cases) {
      const text = await rejection(surface('Sample', props, preamble))
      expect(text).toMatch(new RegExp(`src/surfaces\\.ts:\\d+:\\d+: surface "Sample", ${property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: .*${message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
    }
    // Accepted: the same names where the generated code can hold them.
    const accepted = await propsOf('{ self: boolean; object: string; size: number; toJson: string; surfaceValue: string; init: string; name: string; descriptor: string }')
    expect(accepted.map((prop) => prop.name)).toEqual(['self', 'object', 'size', 'toJson', 'surfaceValue', 'init', 'name', 'descriptor'])
  })

  test('literals and surface names that are not valid Unicode text are refused', async () => {
    expect(await rejection(surface('Sample', "{ mode: 'a\\ud800' | 'b' }"))).toContain('property "mode": the literal "a\\ud800" is not valid Unicode text')
    expect(await rejection(surface('Bad\\udc00', '{ a: string }'))).toContain('surface "Bad\\udc00": the name is not valid Unicode text')
  })
})

describe('contract hash', () => {
  const base: Contract = {
    schema: CONTRACT_SCHEMA,
    surfaces: [
      { name: 'A', props: [{ name: 'x', optional: false, type: { kind: 'string' } }] },
      { name: 'B', props: [] },
    ],
    channels: [],
  }
  const variant = (change: (contract: Contract) => void): string => {
    const copy = structuredClone(base)
    change(copy)
    return contractHash(copy)
  }

  test('is SHA-256 hex and independent of the order of surfaces', () => {
    expect(contractHash(base)).toMatch(/^[0-9a-f]{64}$/)
    expect(variant((c) => c.surfaces.reverse())).toBe(contractHash(base))
  })

  test('covers names and the props schema', () => {
    const hash = contractHash(base)
    expect(variant((c) => c.surfaces.push({ name: 'C', props: [] }))).not.toBe(hash)
    expect(variant((c) => (c.surfaces[0]!.props[0]!.optional = true))).not.toBe(hash)
    expect(variant((c) => (c.surfaces[0]!.props[0]!.type = { kind: 'number' }))).not.toBe(hash)
    expect(variant((c) => c.surfaces[0]!.props.push({ name: 'y', optional: true, type: { kind: 'boolean' } }))).not.toBe(hash)
  })

  test('covers the order of props, because Swift argument labels are positional', () => {
    const hash = contractHash(base)
    expect(variant((c) => c.surfaces[0]!.props.unshift({ name: 'w', optional: false, type: { kind: 'string' } }))).not.toBe(hash)
  })
})

describe('contract reader: structured problems (ContractError.located)', () => {
  async function located(files: Record<string, string>) {
    try {
      await readContract(await contractProject(files))
    } catch (error) {
      expect(error).toBeInstanceOf(ContractError)
      return error as ContractError
    }
    throw new Error('the contract was accepted')
  }

  test('each problem has its file, line, column, surface, property and message; the strings stay as before', async () => {
    const error = await located(surface('Profile', '{ name: string; onTap: () => void }'))
    expect(error.located).toEqual([
      { file: 'src/surfaces.ts', line: 3, column: 43, surface: 'Profile', property: 'onTap', message: expect.stringContaining('a function') },
    ])
    expect(error.problems).toEqual([`src/surfaces.ts:3:43: surface "Profile", property "onTap": ${error.located[0]!.message}`])
  })

  test('a surface-level problem has no property; the duplicate keeps its own wording', async () => {
    const error = await located({
      'src/surfaces.ts': `import { registerSurface } from 'nitro-ui-brownfield'
registerSurface('Cart', () => null)
registerSurface('Cart', () => null)
registerSurface('Bad', () => null as unknown as string, 1 as never)
`,
    })
    expect(error.located[0]).toEqual({ file: 'src/surfaces.ts', line: 3, column: 1, surface: 'Cart', message: 'is registered twice (first at src/surfaces.ts:2:1)' })
    expect(error.problems[0]).toBe('src/surfaces.ts:3:1: surface "Cart" is registered twice (first at src/surfaces.ts:2:1)')
  })

  test('a problem without a source location keeps only its message', () => {
    const error = new ContractError([{ message: '/p/tsconfig.json: cannot be read' }])
    expect(error.located[0]!.file).toBeUndefined()
    expect(error.problems).toEqual(['/p/tsconfig.json: cannot be read'])
    expect(error.message).toContain('(1 problem):\n  /p/tsconfig.json: cannot be read')
  })
})
