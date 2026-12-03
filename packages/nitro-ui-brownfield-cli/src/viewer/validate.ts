import type { Prop, PropType } from '../contract'

/** One problem in a props value: where (a JSON path relative to the props object, `''` for the object itself) and why. */
export interface PropsError {
  path: string
  reason: string
}

/**
 * Checks a JSON value against a surface's props schema (nuib.contract/1). The contract is closed: an unknown key is an
 * error, as TypeScript's excess-property check would make it. `null` is never admitted (an optional prop is left out).
 * Errors come in schema order, then unknown keys in value order.
 */
export function validateProps(props: Prop[], value: unknown, path = ''): PropsError[] {
  const errors: PropsError[] = []
  checkObject(props, value, path, undefined, errors)
  return errors
}

function checkObject(props: Prop[], value: unknown, path: string, typeName: string | undefined, errors: PropsError[]): void {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    errors.push({ path, reason: value === null ? nullReason : `expected an object${typeName === undefined ? '' : ` (${typeName})`}, got ${describe(value)}` })
    return
  }
  const record = value as Record<string, unknown>
  for (const prop of props) {
    const at = join(path, prop.name)
    if (!(prop.name in record) || record[prop.name] === undefined) {
      if (!prop.optional) errors.push({ path: at, reason: `missing required property (${typeLabel(prop.type)})` })
      continue
    }
    checkValue(prop.type, record[prop.name], at, errors)
  }
  const known = new Set(props.map((prop) => prop.name))
  for (const key of Object.keys(record)) {
    if (!known.has(key)) errors.push({ path: join(path, key), reason: `unknown property: the contract has ${props.map((prop) => prop.name).join(', ') || 'no properties'}` })
  }
}

function checkValue(type: PropType, value: unknown, path: string, errors: PropsError[]): void {
  if (value === null) {
    errors.push({ path, reason: nullReason })
    return
  }
  switch (type.kind) {
    case 'string':
    case 'boolean':
      if (typeof value !== type.kind) errors.push({ path, reason: `expected a ${type.kind}, got ${describe(value)}` })
      return
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) errors.push({ path, reason: `expected a number, got ${describe(value)}` })
      return
    case 'enum':
      if (typeof value !== 'string' || !type.values.includes(value)) {
        errors.push({ path, reason: `expected one of ${type.values.map((item) => JSON.stringify(item)).join(', ')}, got ${typeof value === 'string' ? JSON.stringify(value) : describe(value)}` })
      }
      return
    case 'object':
      checkObject(type.properties, value, path, type.name, errors)
      return
    case 'array':
      if (!Array.isArray(value)) {
        errors.push({ path, reason: `expected an array, got ${describe(value)}` })
        return
      }
      value.forEach((item, index) => checkValue(type.element, item, `${path}[${index}]`, errors))
  }
}

const nullReason = 'null is not admitted: leave an optional property out instead'

function join(path: string, key: string): string {
  return path === '' ? key : `${path}.${key}`
}

function describe(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'an array'
  if (typeof value === 'object') return 'an object'
  if (typeof value === 'number' && !Number.isFinite(value)) return 'a non-finite number'
  return `a ${typeof value}`
}

/** A short name of a prop type, for messages. */
export function typeLabel(type: PropType): string {
  switch (type.kind) {
    case 'enum':
    case 'object':
      return type.name
    case 'array':
      return `${typeLabel(type.element)}[]`
    default:
      return type.kind
  }
}
