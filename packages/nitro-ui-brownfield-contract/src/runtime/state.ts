/**
 * Per-runtime state of the JS half: the consumer cache, the module-level lines, the open
 * lines (to stop them when the runtime goes away) and whether the runtime is going away.
 */
import { ContractError } from './errors'
import { REASONS } from './names'

/** Something that must stop when the runtime goes away, without calling native. */
export interface Droppable {
  drop(): void
}

class RuntimeState {
  gone = false
  /** Consumer references by contract name; the hash says which token built it (a hot update may change it). */
  readonly consumers = new Map<string, { hash: string; consumer: unknown }>()
  /** The live module-level line of each contract, by name: a later `provide` of the same name replaces it. */
  readonly modules = new Map<string, Droppable & { withdraw(): void }>()
  readonly open = new Set<Droppable>()

  checkAlive(contract: string, member?: string) {
    if (!this.gone) return
    throw new ContractError({ reason: REASONS.runtimeGone, contract, member }, `The runtime that served ${contract} is going away.`)
  }

  /** "Will destroy": native drops every React line itself; JS stops everything without calling native. */
  dropAll() {
    this.gone = true
    for (const line of [...this.open]) line.drop()
    this.open.clear()
    this.modules.clear()
    this.consumers.clear()
  }
}

export let runtimeState = new RuntimeState()

export function resetRuntimeState() {
  runtimeState.dropAll()
  runtimeState = new RuntimeState()
}
