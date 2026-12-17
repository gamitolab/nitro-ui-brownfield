/**
 * Identifier rules shared by the contract reader (which rejects what cannot be generated) and the Swift and
 * Kotlin emitters (which rely on those checks).
 */

/** Words of a literal or name: split on anything that is not a letter or digit, and on lower→upper changes. */
function words(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word.length > 0)
}

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

/** `points-history` → `PointsHistory`, `Profile` → `Profile`. Undefined when nothing is left. */
export function typeName(text: string): string | undefined {
  const parts = words(text)
  if (parts.length === 0) return undefined
  const name = parts.map(capitalize).join('')
  return /^[0-9]/.test(name) ? `_${name}` : name
}

/** Swift enum case of a string literal: `lastMonth` → `lastMonth`, `last-month` → `lastMonth`, `ALL` → `all`. */
export function swiftCaseName(literal: string): string | undefined {
  const parts = words(literal).map((word) => word.toLowerCase())
  if (parts.length === 0) return undefined
  const name = parts[0]! + parts.slice(1).map(capitalize).join('')
  return /^[0-9]/.test(name) ? `_${name}` : name
}

/** Kotlin enum entry of a string literal: `lastMonth` → `LAST_MONTH`. */
export function kotlinCaseName(literal: string): string | undefined {
  const parts = words(literal).map((word) => word.toUpperCase())
  if (parts.length === 0) return undefined
  const name = parts.join('_')
  return /^[0-9]/.test(name) ? `_${name}` : name
}

/** A prop name must be usable as a parameter name as it is (no renaming: the JSON key and the label agree). */
export const isIdentifier = (name: string): boolean => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)

/** Keywords that need backticks as a Swift parameter or case name. */
const SWIFT_KEYWORDS = new Set([
  'associatedtype', 'class', 'deinit', 'enum', 'extension', 'fileprivate', 'func', 'import', 'init', 'inout', 'internal',
  'let', 'open', 'operator', 'private', 'precedencegroup', 'protocol', 'public', 'rethrows', 'static', 'struct',
  'subscript', 'typealias', 'var', 'break', 'case', 'catch', 'continue', 'default', 'defer', 'do', 'else',
  'fallthrough', 'for', 'guard', 'if', 'in', 'repeat', 'return', 'throw', 'switch', 'where', 'while', 'as', 'Any',
  'false', 'is', 'nil', 'self', 'Self', 'super', 'throws', 'true', 'try', 'await',
])

/** Hard keywords of Kotlin; they need backticks. */
const KOTLIN_KEYWORDS = new Set([
  'as', 'break', 'class', 'continue', 'do', 'else', 'false', 'for', 'fun', 'if', 'in', 'interface', 'is', 'null',
  'object', 'package', 'return', 'super', 'this', 'throw', 'true', 'try', 'typealias', 'typeof', 'val', 'var', 'when',
  'while',
])

export const swiftIdentifier = (name: string): string => (SWIFT_KEYWORDS.has(name) ? `\`${name}\`` : name)
export const kotlinIdentifier = (name: string): string => (KOTLIN_KEYWORDS.has(name) ? `\`${name}\`` : name)

/**
 * Type names a surface may not take. The Swift facade is one module: generated types sit next to the base API,
 * so a surface named like a base type would shadow it. The same names are refused on Android, so one contract
 * generates on both platforms. A test checks this list against the facade's public types.
 */
export const BASE_API_TYPES: readonly string[] = [
  'BootPolicy', 'BootReport', 'BootStage', 'BrownfieldLog', 'BrownfieldRuntime', 'BrownfieldRuntimeListener',
  'BrownfieldRuntimeObserver', 'BundleSource', 'LoadedContent', 'RuntimeState', 'ScriptFile', 'StageOutcome', 'StageTiming',
  'SurfaceActivity', 'SurfaceDescriptor', 'SurfaceDescriptorError', 'SurfaceFailure', 'SurfaceFailureReason', 'SurfaceFragment',
  'SurfaceHost', 'SurfaceHostDelegate', 'SurfaceHostListener', 'SurfaceHostView', 'SurfaceProps', 'SurfaceState', 'SurfaceTimings',
  'SurfaceValue', 'SurfaceViewController',
]

/**
 * The public type names of the contract library (`nitro-ui-brownfield-contract`), on either platform: the Swift and
 * Kotlin runtime of the library declares them next to the generated facade, so a surface may not take one, whether the
 * project uses contracts or not. A list of its own, so `BASE_API_TYPES` stays the base's public types and nothing
 * else. The last two are Kotlin's names for what Swift calls `ContractError` and `ContractError.Reason`.
 */
export const CONTRACT_API_TYPES: readonly string[] = [
  'Contracts', 'Contract', 'ConsumerTarget', 'ContractError', 'ContractCall', 'ContractSurface', 'Provision', 'ProvidedValue',
  'ConsumedValue', 'ValueSubscription', 'JSValueSource', 'ContractFailureReason', 'ContractException',
]

/**
 * Standard-library and Foundation names that would shadow what generated or app code uses: in Swift the facade
 * module imports Foundation, so a surface named `Data` or `URL` would fail in xcodebuild instead of here.
 */
const LANGUAGE_TYPES = [
  // Swift: a type cannot be named Self, and a type member cannot be named Type or Protocol (`Foo.Type`).
  'Self', 'Type', 'Protocol',
  'Any', 'Array', 'Bool', 'Boolean', 'Bundle', 'Character', 'Context', 'Data', 'Date', 'Dictionary', 'Double',
  'Error', 'Float', 'Int', 'List', 'Map', 'Never', 'Object', 'Optional', 'Result', 'Set', 'String', 'Unit', 'URL',
  'UUID',
]

/** Why a surface's generated type name cannot be used, or undefined. `artifact` is `brownfield.name`. */
export function reservedTypeName(name: string, artifact?: string): string | undefined {
  if (BASE_API_TYPES.includes(name)) return 'the name is taken by the base API'
  if (CONTRACT_API_TYPES.includes(name)) return 'the name is taken by the contract library (nitro-ui-brownfield-contract)'
  if (LANGUAGE_TYPES.includes(name)) return 'the name is taken by a standard type'
  if (artifact !== undefined && name === artifact) return 'the name is taken by the entry type (brownfield.name)'
  return undefined
}

/** Props whose names collide with a generated parameter. */
export const RESERVED_PROPS: Record<string, string> = {
  context: 'reserved (the Kotlin view factory takes a context parameter)',
}

/**
 * Why the emitters cannot write a prop of this name, or undefined. `topLevel` props become parameters of the surface's
 * factories; nested ones become members of a generated Swift struct and Kotlin data class. Each entry is a name the
 * generated code uses itself, found by compiling the emitted Swift (test/emit.test.ts) and by reading the Kotlin.
 */
export function reservedPropName(name: string, topLevel: boolean): string | undefined {
  if (name === '_') return "reserved ('_' discards a value in Swift, it cannot name a parameter or a property)"
  if (BASE_API_TYPES.includes(name)) return 'reserved (the name of a base API type, which the generated code calls)'
  if (topLevel) {
    if (RESERVED_PROPS[name] !== undefined) return RESERVED_PROPS[name]
    return TOP_LEVEL_RESERVED[name]
  }
  return NESTED_RESERVED[name]
}

const TOP_LEVEL_RESERVED: Record<string, string> = {
  props: 'reserved (the generated props() builds a local variable of that name)',
  makeSurfaceDescriptor: 'reserved (the Swift factories call makeSurfaceDescriptor)',
  buildMap: 'reserved (the Kotlin factories call buildMap)',
  put: 'reserved (the Kotlin factories call put)',
}

const NESTED_RESERVED: Record<string, string> = {
  self: 'reserved (the Swift initializer assigns self.<name>, and self.self is not a property)',
  init: 'reserved (the Swift initializer: self.init is not a property)',
  Type: 'reserved (a Swift type member cannot be named Type)',
  Protocol: 'reserved (a Swift type member cannot be named Protocol)',
  surfaceValue: 'reserved (the generated Swift member surfaceValue)',
  object: 'reserved (the generated surfaceValue builds a local variable of that name)',
  toJson: 'reserved (the generated Kotlin member toJson)',
  buildMap: 'reserved (the Kotlin toJson() calls buildMap)',
  put: 'reserved (the Kotlin toJson() calls put)',
  size: "reserved (the Kotlin toJson() would read the map's size instead of the property)",
  keys: "reserved (the Kotlin toJson() would read the map's keys instead of the property)",
  values: "reserved (the Kotlin toJson() would read the map's values instead of the property)",
  entries: "reserved (the Kotlin toJson() would read the map's entries instead of the property)",
}

/** True when the text has a lone UTF-16 surrogate, which neither Swift nor Kotlin source can hold as text. */
export function hasLoneSurrogate(text: string): boolean {
  for (const character of text) {
    const code = character.codePointAt(0)!
    if (code >= 0xd800 && code <= 0xdfff) return true
  }
  return false
}

/** A character that must be escaped in a literal: C0 and C1 controls, DEL, and the Unicode line and paragraph separators. */
const isControl = (code: number) => code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029

/** Code that cannot be generated from a contract; the contract reader refuses such contracts first. */
export class GenerateError extends Error {
  override name = 'GenerateError'
}

/** A Swift string literal of `text`: `\\`, `\"`, `\t`, `\n`, `\r`, and `\u{…}` for any other control character. */
export function swiftString(text: string): string {
  let out = '"'
  for (const character of text) {
    const code = character.codePointAt(0)!
    if (code >= 0xd800 && code <= 0xdfff) throw new GenerateError(`${JSON.stringify(text)} has a lone surrogate, which Swift cannot write`)
    if (character === '\\') out += '\\\\'
    else if (character === '"') out += '\\"'
    else if (character === '\t') out += '\\t'
    else if (character === '\n') out += '\\n'
    else if (character === '\r') out += '\\r'
    else if (isControl(code)) out += `\\u{${code.toString(16)}}`
    else out += character
  }
  return `${out}"`
}

/** A Kotlin string literal of `text`: `$` escaped (no string template), `\\uXXXX` for control characters Kotlin has no escape for. */
export function kotlinString(text: string): string {
  let out = '"'
  for (const character of text) {
    const code = character.codePointAt(0)!
    if (code >= 0xd800 && code <= 0xdfff) throw new GenerateError(`${JSON.stringify(text)} has a lone surrogate, which Kotlin source cannot hold as text`)
    if (character === '\\') out += '\\\\'
    else if (character === '"') out += '\\"'
    else if (character === '$') out += '\\$'
    else if (character === '\t') out += '\\t'
    else if (character === '\n') out += '\\n'
    else if (character === '\r') out += '\\r'
    else if (character === '\b') out += '\\b'
    else if (isControl(code)) out += `\\u${code.toString(16).padStart(4, '0')}`
    else out += character
  }
  return `${out}"`
}
