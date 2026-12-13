import type { Contract } from 'nitro-ui-brownfield-contract'

export interface Orders extends Contract {
  showOrder(id: string): boolean
}
