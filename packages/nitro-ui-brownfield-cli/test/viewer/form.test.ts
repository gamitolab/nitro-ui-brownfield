import { describe, expect, test } from 'bun:test'
import { formFields, initialProps } from '../../src/viewer/form'
import { validateProps } from '../../src/viewer/validate'
import { contract, pointsHistoryProps } from './fixture'

describe('schema → form model', () => {
  test('every admitted type maps to its control: text, number, toggle, picker, section, list; optional is a flag', () => {
    expect(formFields(pointsHistoryProps)).toEqual([
      { key: 'userId', label: 'userId', optional: false, control: { kind: 'text' } },
      { key: 'filter', label: 'filter', optional: true, control: { kind: 'picker', type: 'Filter', options: ['lastMonth', 'all'] } },
      { key: 'limit', label: 'limit', optional: false, control: { kind: 'number' } },
      { key: 'compact', label: 'compact', optional: false, control: { kind: 'toggle' } },
      {
        key: 'address',
        label: 'address',
        optional: true,
        control: {
          kind: 'section',
          type: 'Address',
          fields: [
            { key: 'street', label: 'street', optional: false, control: { kind: 'text' } },
            { key: 'zip', label: 'zip', optional: true, control: { kind: 'text' } },
          ],
        },
      },
      { key: 'tags', label: 'tags', optional: false, control: { kind: 'list', element: { kind: 'text' } } },
      {
        key: 'stops',
        label: 'stops',
        optional: true,
        control: {
          kind: 'list',
          element: {
            kind: 'section',
            type: 'Address',
            fields: [
              { key: 'street', label: 'street', optional: false, control: { kind: 'text' } },
              { key: 'zip', label: 'zip', optional: true, control: { kind: 'text' } },
            ],
          },
        },
      },
    ])
  })

  test('field order is declaration order (the contract order)', () => {
    expect(formFields(pointsHistoryProps).map((field) => field.key)).toEqual(pointsHistoryProps.map((prop) => prop.name))
  })

  test('initial props fill every required prop with an empty value of its type and leave optional ones out', () => {
    expect(initialProps(pointsHistoryProps)).toEqual({ userId: '', limit: 0, compact: false, tags: [] })
  })

  test('a required enum starts at its first value and a required object with its own required members', () => {
    const props = [
      { name: 'mode', optional: false, type: { kind: 'enum' as const, name: 'Mode', values: ['a', 'b'] } },
      {
        name: 'where',
        optional: false,
        type: { kind: 'object' as const, name: 'Where', properties: [{ name: 'x', optional: false, type: { kind: 'number' as const } }] },
      },
    ]
    expect(initialProps(props)).toEqual({ mode: 'a', where: { x: 0 } })
  })

  test('the initial props of every surface are valid against its own schema', () => {
    for (const surface of contract.surfaces) expect(validateProps(surface.props, initialProps(surface.props))).toEqual([])
  })
})

describe('props validation, with located errors', () => {
  const valid = { userId: '42', limit: 10, compact: true, tags: ['a'], filter: 'all', address: { street: 'Main' }, stops: [{ street: 'A', zip: '1' }] }

  test('valid props give no error', () => {
    expect(validateProps(pointsHistoryProps, valid)).toEqual([])
  })

  test('a missing required prop, an unknown key and a wrong type name the path', () => {
    const { userId: _, ...withoutUser } = valid
    expect(validateProps(pointsHistoryProps, { ...withoutUser, limit: '10', color: 'red' })).toEqual([
      { path: 'userId', reason: 'missing required property (string)' },
      { path: 'limit', reason: 'expected a number, got a string' },
      { path: 'color', reason: 'unknown property: the contract has userId, filter, limit, compact, address, tags, stops' },
    ])
  })

  test('a literal union value outside the union names the allowed values', () => {
    expect(validateProps(pointsHistoryProps, { ...valid, filter: 'lastYear' })).toEqual([
      { path: 'filter', reason: 'expected one of "lastMonth", "all", got "lastYear"' },
    ])
  })

  test('nested objects and arrays are checked member by member', () => {
    expect(validateProps(pointsHistoryProps, { ...valid, address: { zip: 7 }, tags: ['a', 3], stops: [{ street: 'A' }, 'B'] })).toEqual([
      { path: 'address.street', reason: 'missing required property (string)' },
      { path: 'address.zip', reason: 'expected a string, got a number' },
      { path: 'tags[1]', reason: 'expected a string, got a number' },
      { path: 'stops[1]', reason: 'expected an object (Address), got a string' },
    ])
  })

  test('null is refused (an optional prop is left out instead) and so is a non-object', () => {
    expect(validateProps(pointsHistoryProps, { ...valid, filter: null })).toEqual([
      { path: 'filter', reason: 'null is not admitted: leave an optional property out instead' },
    ])
    expect(validateProps(pointsHistoryProps, [1])).toEqual([{ path: '', reason: 'expected an object, got an array' }])
  })
})
