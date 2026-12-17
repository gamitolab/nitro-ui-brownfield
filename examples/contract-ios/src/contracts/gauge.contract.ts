// Each React screen provides it: the host asks how many times the screen rendered since a mark.
import type { Contract } from 'nitro-ui-brownfield-contract'

export type GaugeReport = { renders: number; lastSeen: number }

export interface Gauge extends Contract {
  mark(): void
  report(): GaugeReport
}
