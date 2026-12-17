// A number the host app changes many times while a React screen may be covered.
import type { Contract, Value } from 'nitro-ui-brownfield-contract'

export interface Ticker extends Contract {
  count: Value<number>
}
