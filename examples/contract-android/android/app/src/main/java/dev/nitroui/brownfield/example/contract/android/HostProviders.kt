package dev.nitroui.brownfield.contract.android

import nitroui.brownfield.BrownfieldRuntime
import nitroui.brownfield.contract.AnalyticsEvent
import nitroui.brownfield.contract.Contracts
import nitroui.brownfield.contract.JournalProvider
import nitroui.brownfield.contract.Journal
import nitroui.brownfield.contract.Order
import nitroui.brownfield.contract.Outcome
import nitroui.brownfield.contract.OutcomeStatus
import nitroui.brownfield.contract.ProvidedValue
import nitroui.brownfield.contract.Provision
import nitroui.brownfield.contract.Quote
import nitroui.brownfield.contract.Session
import nitroui.brownfield.contract.Shop
import nitroui.brownfield.contract.ShopProvider
import nitroui.brownfield.contract.Ticker
import nitroui.brownfield.contract.TickerProvider
import nitroui.brownfield.contract.Versioned
import nitroui.brownfield.contract.VersionedProvider

// What the host provides, in plain Kotlin. The interfaces are generated from src/contracts/*.contract.ts.

class ShopHost(private val name: String, initial: Session) : ShopProvider {
  override val session = ProvidedValue(initial)

  override fun translate(key: String): String = if (key == "cart.title") (if (name == "main") "Cart" else "Basket") else key

  override fun quote(order: Order): Quote = Quote(subtotal = order.total, tax = order.total * 0.25, total = order.total * 1.25)

  override suspend fun getAccessToken(): String = "token-1"

  override suspend fun checkout(order: Order): Outcome = Outcome(status = OutcomeStatus.PAID, reference = "R-${order.id}")

  override fun trackEvent(event: AnalyticsEvent) = DemoLog.line("trackEvent STEP host received ${event.name}=${event.value}")

  override fun failNow(reason: String): String = throw IllegalStateException("host failed on purpose ($reason)")

  override suspend fun failLater(reason: String): String = throw IllegalStateException("host rejected on purpose ($reason)")
}

/**
 * A `Shop` whose `trackEvent` restarts the runtime once, from inside the JavaScript call that reached it (B8 K1). The
 * other members answer like [inner].
 */
class RestartingShop(private val inner: ShopHost) : ShopProvider by inner {
  /** What the one restart saw, or null before React called `trackEvent`. */
  var restart: RestartCall? = null

  override fun trackEvent(event: AnalyticsEvent) {
    if (restart == null) restart = RestartCall.now()
    inner.trackEvent(event)
  }
}

/** A `BrownfieldRuntime.restart()` called here: whether it returned before the runtime changed, and the native frames. */
class RestartCall(val deferred: Boolean, val generation: Long, val nativeFrames: String) {
  companion object {
    fun now(): RestartCall {
      val before = BrownfieldRuntime.generation
      val frames = Thread.currentThread().stackTrace.filter { it.isNativeMethod }
        .joinToString(",") { "${it.className.substringAfterLast('.')}.${it.methodName}" }
      BrownfieldRuntime.restart()
      return RestartCall(deferred = BrownfieldRuntime.generation == before, generation = before, nativeFrames = frames)
    }
  }
}

class JournalHost : JournalProvider {
  override fun write(line: String) = DemoLog.line(line)
}

class TickerHost : TickerProvider {
  override val count = ProvidedValue(0.0)
}

class VersionedHost : VersionedProvider {
  override fun ping(): String = "pong"
}

/** The host's providers, registered once at launch. They survive a restart of the JavaScript runtime. */
object HostContracts {
  val shop = ShopHost("main", Session(userId = "guest", signedIn = false))
  val altShop = ShopHost("alt", Session(userId = "member-7", signedIn = true))
  val ticker = TickerHost()
  var shopProvision: Provision? = null

  fun provideAll() {
    try {
      shopProvision = Contracts.provide(Shop, shop)
      Contracts.provide(Journal, JournalHost())
      Contracts.provide(Ticker, ticker)
      Contracts.provide(Versioned, VersionedHost())
      DemoLog.line("startup STEP host providers registered")
    } catch (error: Exception) {
      DemoLog.line("startup FAIL host providers: ${describe(error)}")
    }
  }
}
