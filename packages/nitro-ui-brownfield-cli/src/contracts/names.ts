import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Contract, namedTypes } from '../contract'
import type { ContractProblem } from '../contract-reader'
import { BASE_API_TYPES, typeName } from '../names'
import type { ContractTypeName } from './generator'

/**
 * The name cross-check of a project with contracts, run before anything is built. The generated contract code is
 * compiled next to the generated facade and the base API, so one name cannot be two types. Every type name the
 * contract set declares (each contract and each named type it reaches, as the library's generator reads them) and
 * every type the generator writes for a contract (its provider, consumer and functions types) is checked against:
 *
 * - the type names generated for the project's surfaces (a surface and the named types of its props), which also
 *   means that a surface may not take a contract type's name;
 * - the entry type, `brownfield.name`;
 * - the public types of the base API;
 * - the words the iOS facade barrier refuses in a public interface.
 *
 * The contract library's own fixed names are refused for a surface in names.ts (`CONTRACT_API_TYPES`) and for a
 * contract type by the library's generator.
 */

/** The barrier script in the installed `nitro-ui-brownfield`, relative to it; ios.ts runs it on the packaged XCFramework. */
export const FACADE_BARRIER_SCRIPT = 'scripts/check-facade-interface.sh'

/** The two patterns of the barrier that match names (the third check is an import allowlist). */
export interface BarrierPatterns {
  /** `SPEC_PATTERN`: substrings that may not appear anywhere in the interface. */
  spec: RegExp
  /** `TYPE_PATTERN`: whole engine-side names. */
  type: RegExp
}

/**
 * Reads `SPEC_PATTERN` and `TYPE_PATTERN` from the barrier script: one source of truth, so a name this check accepts
 * is a name the barrier accepts. The patterns are `grep -E` expressions that JavaScript reads the same way (alternation,
 * `\b`, `\w`). Throws when the script does not assign one of them as a single-quoted string.
 */
export function parseBarrierPatterns(script: string, location: string): BarrierPatterns {
  const read = (variable: string): RegExp => {
    const match = new RegExp(`^${variable}='([^']*)'$`, 'm').exec(script)
    if (match === null) {
      throw new Error(`${location} assigns no ${variable}='…': this nitro-ui-brownfield-cli reads the names the iOS facade barrier refuses from it. Install the nitro-ui-brownfield version with the same number as nitro-ui-brownfield-cli.`)
    }
    return new RegExp(match[1]!)
  }
  return { spec: read('SPEC_PATTERN'), type: read('TYPE_PATTERN') }
}

/** The barrier patterns of the `nitro-ui-brownfield` installed at `library`. */
export function barrierPatterns(library: string): BarrierPatterns {
  const path = join(library, FACADE_BARRIER_SCRIPT)
  if (!existsSync(path)) throw new Error(`The installed nitro-ui-brownfield (${library}) has no ${FACADE_BARRIER_SCRIPT}, which this nitro-ui-brownfield-cli reads the refused names from.`)
  return parseBarrierPatterns(readFileSync(path, 'utf8'), path)
}

/** The word of `name` the barrier refuses, or undefined. */
export function barrierWord(name: string, patterns: BarrierPatterns): string | undefined {
  return patterns.spec.exec(name)?.[0] ?? patterns.type.exec(name)?.[0]
}

/** The type names generated for the surfaces, each with what it is generated for. */
function surfaceTypeNames(contract: Contract): Map<string, string> {
  const names = new Map<string, string>()
  for (const surface of contract.surfaces) {
    const generated = typeName(surface.name)
    if (generated !== undefined && !names.has(generated)) names.set(generated, `surface "${surface.name}"`)
    for (const type of namedTypes(surface)) if (!names.has(type.name)) names.set(type.name, `the props type ${type.name} of surface "${surface.name}"`)
  }
  return names
}

/**
 * The collisions of the contract set's type names, one problem each, located at the contract or type. Each message
 * names the contract type, what it collides with, and what to rename.
 */
export function crossCheckNames(input: { types: ContractTypeName[]; surfaces: Contract; artifact: string; barrier: BarrierPatterns }): ContractProblem[] {
  const { types, surfaces, artifact, barrier } = input
  const generated = surfaceTypeNames(surfaces)
  const problems: ContractProblem[] = []
  for (const type of types) {
    const subject =
      type.kind === 'contract' ? `contract "${type.name}"` : type.kind === 'type' ? `contract type "${type.name}"` : `type "${type.name}" that contract "${type.generatedFor}" generates`
    // A generated name follows its contract's name: renaming the contract is the only way to change it.
    const what = type.kind === 'type' ? 'type' : 'contract'
    let message: string | undefined
    const surface = generated.get(type.name)
    const word = barrierWord(type.name, barrier)
    if (surface !== undefined) {
      message = `its name is also the type generated for ${surface}, and both are compiled into one binary: rename the ${what} or the surface${surface.startsWith('surface') ? '' : "'s type"}`
    } else if (type.name === artifact) {
      message = `its name is the entry type (brownfield.name "${artifact}"): rename the ${what} or change brownfield.name`
    } else if (BASE_API_TYPES.includes(type.name)) {
      message = `its name is the base API type ${type.name}: rename the ${what}`
    } else if (word !== undefined) {
      message = `its name ${word === type.name ? 'is' : 'contains'} "${word}", which the iOS facade barrier (${FACADE_BARRIER_SCRIPT}) refuses in a public interface: rename the ${what}`
    }
    if (message !== undefined) problems.push({ file: type.file, line: type.line, column: type.column, message, text: `${subject}: ${message}` })
  }
  return problems
}
