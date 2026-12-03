import type { Prop, PropType } from '../contract'

/**
 * The props form of a surface, as data (generated from the manifest's props schema). The CLI
 * computes it from the contract and the viewer app only draws it, so the iOS and Android viewers draw the same form
 * and a contract change reaches the viewer as data, without rebuilding its native code.
 *
 * One control per admitted type: string → text, number → number, boolean → toggle, literal union → picker, nested
 * object → section, array → editable list. `optional` is a flag on the field: the viewer shows a switch that adds or
 * removes the prop, plus the control.
 */
export type Control =
  | { kind: 'text' }
  | { kind: 'number' }
  | { kind: 'toggle' }
  | { kind: 'picker'; type: string; options: string[] }
  | { kind: 'section'; type: string; fields: Field[] }
  | { kind: 'list'; element: Control }

export interface Field {
  /** The prop's JSON key. */
  key: string
  label: string
  optional: boolean
  control: Control
}

/** The fields of a props schema, in declaration order (the contract's order). */
export function formFields(props: Prop[]): Field[] {
  return props.map((prop) => ({ key: prop.name, label: prop.name, optional: prop.optional, control: control(prop.type) }))
}

function control(type: PropType): Control {
  switch (type.kind) {
    case 'string':
      return { kind: 'text' }
    case 'number':
      return { kind: 'number' }
    case 'boolean':
      return { kind: 'toggle' }
    case 'enum':
      return { kind: 'picker', type: type.name, options: [...type.values] }
    case 'object':
      return { kind: 'section', type: type.name, fields: formFields(type.properties) }
    case 'array':
      return { kind: 'list', element: control(type.element) }
  }
}

/**
 * The props a surface opens with when no preset is chosen: every required prop with the empty value of its type
 * (`""`, `0`, `false`, the first member of a union, an object of its own required members, `[]`); optional props left
 * out. The result is valid against the schema.
 */
export function initialProps(props: Prop[]): Record<string, unknown> {
  const value: Record<string, unknown> = {}
  for (const prop of props) if (!prop.optional) value[prop.name] = emptyValue(prop.type)
  return value
}

export function emptyValue(type: PropType): unknown {
  switch (type.kind) {
    case 'string':
      return ''
    case 'number':
      return 0
    case 'boolean':
      return false
    case 'enum':
      return type.values[0] ?? ''
    case 'object':
      return initialProps(type.properties)
    case 'array':
      return []
  }
}
