import type { Contract, Value } from 'nitro-ui-brownfield-contract'

/**
 * Provided by the native app; the surfaces call it. `nuib package` generates the native half into the binary
 * (`AppServicesProvider`, `AppServicesConsumer`) and the TypeScript half into `src/contracts/generated`.
 */
export interface AppServices extends Contract {
  /** A sync call: the greeting the `Profile` surface shows. */
  greeting(name: string): string
  /** A Promise call: what the `Profile` surface's "Check in" button asks the app. */
  checkIn(): Promise<string>
  /** A value the native app sets; the `Counter` block shows it. */
  messages: Value<number>
}

/** Provided by the `Counter` block while it is on screen; the native screen around it calls it. */
export interface CounterReport extends Contract {
  /** What the block shows now, as React rendered it. */
  describe(): string
  /** The same as a Promise call, which the app may make from any thread. */
  describeLater(): Promise<string>
}
