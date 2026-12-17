// What React provides and the host app consumes. A screen provides it while mounted (useProvide), and the bundle
// also provides it at module level (provide), so the host can see which one answers.
import type { Contract, Value } from 'nitro-ui-brownfield-contract'
import type { Order } from './shop.contract'

export type OrderSummary = { id: string; lines: number; label: string }

export interface Orders extends Contract {
  whoAnswers(): string                          // sync call with a result: "module" or "screen:<label>"
  showOrder(id: string): boolean                // sync call
  summarize(order: Order): Promise<OrderSummary> // Promise call, struct in and struct out
  note(text: string): void                      // call without an answer
  cartCount: Value<number>                      // a value React changes
  failNow(reason: string): string               // the React implementation throws
  failLater(reason: string): Promise<string>    // the React implementation rejects
}
