// What the host app provides so React can write lines into the host's log and on-screen journal.
import type { Contract } from 'nitro-ui-brownfield-contract'

export interface Journal extends Contract {
  write(line: string): void
}
