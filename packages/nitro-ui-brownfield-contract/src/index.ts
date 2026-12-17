/**
 * nitro-ui-brownfield-contract, package root.
 *
 * - The contract vocabulary (`Contract`, `Value`, `Int64`, `UInt64`): types only, the only names a contract file
 *   imports, so a contract file pulls in no runtime code.
 * - The React side of the runtime: consume, provide, the value hook, the typed error, and the types the generated
 *   TypeScript half references (`ContractToken`, `MemberDescriptor`).
 *
 * The public names are listed in `src/runtime/names.ts`. The generator is the
 * `nitro-ui-brownfield-contract/generator` entry.
 */
export type { Contract, Int64, UInt64, Value } from './contract'
export { consume, useContract } from './runtime/consume'
export { ContractError } from './runtime/errors'
export type { ContractFailureReason } from './runtime/names'
export type { ContractToken, MemberDescriptor } from './runtime/ports'
export { provide, providedValue, useProvide } from './runtime/provide'
export type { Consumer, ProvidedValue, ProvideOptions, ProviderOf, Provision, ValueRef } from './runtime/types'
export { useValue } from './runtime/value'
