// The host app provides it. `src/contracts-variant/versioned.contract.ts` is the same contract with one member
// changed, used only to stage the contract-mismatch case (README, "Running the scenarios").
import type { Contract } from 'nitro-ui-brownfield-contract'

export interface Versioned extends Contract {
  ping(): string
}
