// A second contract file: `Money` is declared here and used by `Wide` too, so its spec lives in `Extra.nitro.ts`.
import type { Contract } from 'nitro-ui-brownfield-contract'

export type Money = { amount: number; currency: string }

export interface Extra extends Contract {
  price(): Money
}
