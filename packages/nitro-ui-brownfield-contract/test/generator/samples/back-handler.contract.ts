import type { Contract } from 'nitro-ui-brownfield-contract'

export interface BackHandler extends Contract {
  handleBack(): boolean
}
