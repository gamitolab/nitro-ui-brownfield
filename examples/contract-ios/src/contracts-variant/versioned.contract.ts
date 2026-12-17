// The changed copy of `src/contracts/versioned.contract.ts`: `ping` takes a parameter, so its hash differs.
// Only `bun run contracts:variant` reads it (README, "Running the scenarios").
import type { Contract } from 'nitro-ui-brownfield-contract'

export interface Versioned extends Contract {
  ping(reason: string): string
}
