/**
 * Providers that live outside any screen (the module-level fallback): they answer when no active screen provides the contract.
 * Evaluated once per JavaScript runtime, so a restart or a reload registers them again.
 */
import { provide, providedValue } from 'nitro-ui-brownfield-contract'
import { Loyalty } from './contracts/generated/loyalty.contract.generated'
import { Orders } from './contracts/generated/orders.contract.generated'
import { describeError, report } from './journal'

/** The module-level cart count starts at 100, so the host can tell it from a screen's (which starts at 0). */
export const moduleCartCount = providedValue(100)
export const loyaltyPoints = providedValue(120)

try {
  provide(Orders, {
    whoAnswers: () => 'module',
    showOrder: () => true,
    summarize: async (order) => ({ id: order.id, lines: order.items.length, label: 'module' }),
    note(text) {
      report(`note STEP module received "${text}"`)
    },
    cartCount: moduleCartCount,
    failNow(reason) {
      throw new Error(`module failed on purpose (${reason})`)
    },
    failLater: async (reason) => {
      throw new Error(`module rejected on purpose (${reason})`)
    },
  })
  provide(Loyalty, {
    points: loyaltyPoints,
    redeem: async (code) => {
      loyaltyPoints.set(loyaltyPoints.get() + 10)
      report(`loyalty STEP redeemed ${code}`)
      return loyaltyPoints.get()
    },
  })
  report('startup STEP module-level providers registered')
} catch (error) {
  console.log(`[contract-demo] startup FAIL module-level providers: ${describeError(error)}`)
}
