import type { Contract, Value } from 'nitro-ui-brownfield-contract'

export interface Loyalty extends Contract {
  points: Value<number>
  redeem(code: string): Promise<void>
}
