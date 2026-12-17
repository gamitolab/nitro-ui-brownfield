/**
 * Every result line React produces goes to the host through the `Journal` contract, so a verifier reads React's
 * results and the host's in one log, under one prefix (README, "Running the scenarios"). A line is `<scenario> <PASS|FAIL|SKIP|STEP> <detail>`.
 */
import { consume, ContractError } from 'nitro-ui-brownfield-contract'
import { Journal } from './contracts/generated/journal.contract.generated'

export const PREFIX = '[contract-demo]'

export function report(line: string): void {
  try {
    consume(Journal).write(line)
  } catch (error) {
    console.log(`${PREFIX} ${line} (the host journal failed: ${describeError(error)})`)
  }
}

/** `reason: message`, with both hashes for a mismatch; the text the screens and the journal show. */
export function describeError(error: unknown): string {
  if (error instanceof ContractError) {
    const hashes = error.reason === 'contract-mismatch' ? ` bundleHash=${error.bundleHash} binaryHash=${error.binaryHash}` : ''
    return `ContractError ${error.reason}${hashes}: ${error.message}`
  }
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error)
}

/** The reason of a `ContractError`, or `not-a-contract-error`. */
export function reasonOf(error: unknown): string {
  return error instanceof ContractError ? error.reason : 'not-a-contract-error'
}
