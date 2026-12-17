// What the host app provides and React consumes: a small shop.
import type { Contract, Value } from 'nitro-ui-brownfield-contract'

export type Order = { id: string; total: number; items: string[] }
export type Quote = { subtotal: number; tax: number; total: number }
export type OutcomeStatus = 'paid' | 'declined'
export type Outcome = { status: OutcomeStatus; reference: string }
export type AnalyticsEvent = { name: string; value: number }
export type Session = { userId: string; signedIn: boolean }

export interface Shop extends Contract {
  translate(key: string): string               // sync call with a result
  quote(order: Order): Quote                   // sync call, struct in and struct out
  getAccessToken(): Promise<string>            // Promise call
  checkout(order: Order): Promise<Outcome>     // Promise call, struct in and struct out
  trackEvent(event: AnalyticsEvent): void      // call without an answer
  session: Value<Session>                      // a value the host changes
  failNow(reason: string): string              // the host's implementation throws (Kotlin only; see README)
  failLater(reason: string): Promise<string>   // the host's implementation rejects
}
