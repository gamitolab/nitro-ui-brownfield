// Nobody provides this contract: both sides see the typed "no provider" failure and decide what to do.
import type { Contract } from 'nitro-ui-brownfield-contract'

export interface Coupons extends Contract {
  apply(code: string): boolean
  applyLater(code: string): Promise<boolean>
}
