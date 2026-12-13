/**
 * THE BINDING POINT. The one place where the runtime meets the base and the generated native module.
 *
 * In production, `base.ts` calls `bindRuntime` with the base's internal API (`nitro-ui-brownfield/internal`: surface
 * identity, activity, `flushSurface`, runtime lifecycle) when the package entry (`src/main.ts`) is evaluated, before
 * app code can reach the runtime. Unbound (the runtime modules imported without the entry, as the unit tests do),
 * every public entry point fails with `ContractError` (`runtime-gone`, with a message that says the runtime is not
 * bound) instead of running half-wired.
 *
 * Tests call `bindRuntime` with fakes and the returned function to unbind.
 */
import { ContractError } from './errors'
import { REASONS } from './names'
import type { RuntimePorts } from './ports'
import { resetRuntimeState, runtimeState } from './state'

/** The base package whose internal API `base.ts` binds. */
export const BASE_PACKAGE = 'nitro-ui-brownfield'

let bound: RuntimePorts | undefined
let stopLifecycle: (() => void) | undefined

/** Binds the runtime to the base. Returns a function that unbinds it (tests). A second bind replaces the first. */
export function bindRuntime(ports: RuntimePorts): () => void {
  stopLifecycle?.()
  bound = ports
  resetRuntimeState()
  stopLifecycle = ports.lifecycle?.subscribeRuntimeWillDestroy(() => runtimeState.dropAll())
  const mine = ports
  return () => {
    if (bound !== mine) return
    stopLifecycle?.()
    stopLifecycle = undefined
    bound = undefined
    resetRuntimeState()
  }
}

/** The bound ports; fails loudly when nothing is bound or the runtime is going away. */
export function boundPorts(contract: string): RuntimePorts {
  if (bound === undefined) {
    throw new ContractError(
      { reason: REASONS.runtimeGone, contract },
      `The contract runtime is not bound to ${BASE_PACKAGE}: nothing can be provided or consumed (${contract}).`,
    )
  }
  runtimeState.checkAlive(contract)
  return bound
}
