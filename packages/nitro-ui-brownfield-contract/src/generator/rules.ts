/**
 * The numbered rules of the contract language that refuse input: the one table the diagnostics and the README
 * read. A number is stable once published. The numbers have gaps: the numbers missing here refuse nothing and no
 * diagnostic names them. `text` is one line, written so that it reads alone, without a final full stop.
 */
export const CONTRACT_RULES = [
  { number: 1, text: 'One declaration per type name in a module, ignoring case, and no generic type or call other than `Value<T>`' },
  { number: 2, text: 'A value `x` generates the names `getX` and `addOnXChangedListener`; no other member of the contract may take them' },
  { number: 4, text: 'A missing value is `undefined` (`T | undefined` or `name?: T`), never `null`' },
  { number: 5, text: '`number` is a double; a 64-bit integer is `Int64` or `UInt64`, and a set of numbers is a numeric `enum`' },
  { number: 6, text: 'An error is never a value; a failure rejects the Promise or throws the typed error of the library' },
  { number: 7, text: 'A union may not hold a struct; use one struct with an enum field for the kind' },
  { number: 8, text: 'A union is a named type, never written inline' },
  { number: 9, text: 'No tuples; a group of values is a named struct' },
  { number: 12, text: 'A member, a parameter or a struct field may not take a name that is reserved in C++, Swift, Kotlin or TypeScript' },
  { number: 13, text: 'No function types; a late result is a `Promise` and something that changes is a `Value<T>`' },
  { number: 15, text: 'Contract names differ ignoring case, and no contract, type or member may take a name the generated code declares' },
] as const satisfies readonly { number: number; text: string }[]

export type ContractRule = (typeof CONTRACT_RULES)[number]
export type ContractRuleNumber = ContractRule['number']

/** The row of rule `number`. */
export function contractRule(number: ContractRuleNumber): ContractRule {
  return CONTRACT_RULES.find((rule) => rule.number === number)!
}
