// A React screen with unsaved changes answers the host's back button.
import type { Contract, Value } from 'nitro-ui-brownfield-contract'

export interface BackHandler extends Contract {
  handleBack(): boolean
  unsaved: Value<boolean>
}
