import type { SourceLocation } from './model'

/**
 * Every refusal the reader and the validator can give. A code is stable once published: the emitters, tests and
 * docs match on it. `rule` is the number of the contract-language rule the code applies (the groups below; the
 * numbers are stable and have gaps, because some rules refuse nothing), or `null` when the refusal has no numbered
 * rule (a shape nitrogen rejects, or one the contract language does not have).
 */
export const DIAGNOSTICS = {
  // Rule 1: names of structs and enums; generic aliases.
  TYPE_NAME_CONFLICT: { rule: 1 },
  GENERIC_TYPE: { rule: 1 },
  // Rule 2: names generated for a value.
  VALUE_NAME_COLLISION: { rule: 2 },
  // Rule 4: optional only, never null.
  NULL_TYPE: { rule: 4 },
  // Rule 5: number against 64-bit.
  BARE_BIGINT: { rule: 5 },
  NUMBER_LITERAL_UNION: { rule: 5 },
  // Rule 6: errors.
  ERROR_TYPE: { rule: 6 },
  // Rule 7: unions of structs.
  UNION_OF_STRUCTS: { rule: 7 },
  // Rule 8: inline unions.
  INLINE_UNION: { rule: 8 },
  // Rule 9: tuples.
  TUPLE: { rule: 9 },
  // Rule 12: reserved and keyword names.
  RESERVED_NAME: { rule: 12 },
  // Rule 13: callback parameters.
  CALLBACK: { rule: 13 },
  // Rule 15: contract names against class names.
  CONTRACT_NAME_CONFLICT: { rule: 15 },
  GENERATED_NAME_CONFLICT: { rule: 15 },
  // Names the emitters use: platform type names, and enum values as Swift cases and Kotlin entries.
  PLATFORM_TYPE_NAME: { rule: null },
  ENUM_CASE_COLLISION: { rule: null },
  ENUM_CASE_NAME: { rule: null },
  // A control character in a string-literal value; nitrogen and Swift string literals reject it.
  ENUM_VALUE_CHARACTER: { rule: null },
  // A file name nitrogen would generate passes the platform limit minus a margin.
  FILE_NAME_TOO_LONG: { rule: null },
  // Shapes nitrogen rejects, and the contract language itself.
  SYNTAX_ERROR: { rule: null },
  TYPESCRIPT_ERROR: { rule: null },
  NO_CONTRACT: { rule: null },
  VOCABULARY_IMPORT: { rule: null },
  CONTRACT_EXTENDS: { rule: null },
  EMPTY_CONTRACT: { rule: null },
  DUPLICATE_MEMBER: { rule: null },
  OPTIONAL_MEMBER: { rule: null },
  UNSUPPORTED_MEMBER: { rule: null },
  PROPERTY_NOT_VALUE: { rule: null },
  VALUE_POSITION: { rule: null },
  PROMISE_POSITION: { rule: null },
  VOID_POSITION: { rule: null },
  OPTIONAL_POSITION: { rule: null },
  REST_PARAMETER: { rule: null },
  MISSING_TYPE: { rule: null },
  INVALID_NAME: { rule: null },
  NON_ASCII_NAME: { rule: null },
  LITERAL_TYPE: { rule: null },
  ANONYMOUS_OBJECT: { rule: null },
  EMPTY_STRUCT: { rule: null },
  RECURSIVE_TYPE: { rule: null },
  STRUCT_SHAPE: { rule: null },
  RECORD_KEY: { rule: null },
  DATE_TYPE: { rule: null },
  MAP_SET_TYPE: { rule: null },
  ANY_UNKNOWN: { rule: null },
  UNION_CASE: { rule: null },
  ENUM_SHAPE: { rule: null },
  ALIAS_NOT_SUPPORTED: { rule: null },
  UNKNOWN_TYPE: { rule: null },
  UNSUPPORTED_TYPE: { rule: null },
} as const satisfies Record<string, { rule: number | null }>

export type DiagnosticCode = keyof typeof DIAGNOSTICS

export interface Diagnostic extends SourceLocation {
  code: DiagnosticCode
  /** The number of the contract-language rule, or null for a refusal without a numbered rule. */
  rule: number | null
  contract?: string
  member?: string
  /** What is wrong and what to write instead. */
  message: string
}

export function diagnostic(
  code: DiagnosticCode,
  location: SourceLocation,
  message: string,
  subject: { contract?: string; member?: string } = {},
): Diagnostic {
  return { code, rule: DIAGNOSTICS[code].rule, ...location, ...subject, message }
}

/** `file:line:column: CODE (rule N) contract "C", member "m": message` */
export function formatDiagnostic(d: Diagnostic): string {
  const rule = d.rule === null ? '' : ` (rule ${d.rule})`
  const subject = [d.contract && `contract "${d.contract}"`, d.member && `member "${d.member}"`].filter(Boolean).join(', ')
  return `${d.file}:${d.line}:${d.column}: ${d.code}${rule}${subject ? ` ${subject}` : ''}: ${d.message}`
}
