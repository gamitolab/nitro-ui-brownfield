package dev.nitroui.brownfield.example.contract.android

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
 * A `Shop` whose `trackEvent` restarts the runtime once, from inside the JavaScript call that reached it. The other
 * members answer like [inner].
 */
class RestartingShop(private val inner: ShopHost) : ShopProvider by inner {
  /** What the one restart saw, or null before React called `trackEvent`. */
  var restart: RestartCall? = null

  override fun trackEvent(event: AnalyticsEvent) {
    if (restart == null) restart = RestartCall.now()
    inner.trackEvent(event)
  }
}

/**
 * A `BrownfieldRuntime.restart()` called from host code: whether it was called, whether it returned before the
 * runtime changed, the generation before it, and the native frames on the Java stack (which tell the entry paths
 * into JavaScript apart).
 *
 * The base defers a restart called inside a JavaScript call to the next main-looper turn; it tells "inside" from the
 * Java stack, by a native frame of a class that is not the platform's. A restart it did not defer would destroy the
 * runtime under the running JavaScript and end the process. So, to report a FAIL line instead of a crash, the call
 * is made only when the stack holds such a frame; otherwise [called] is false and the scenario fails.
 */
class RestartCall(val called: Boolean, val deferred: Boolean, val generation: Long, val nativeFrames: String) {
  companion object {
    private val PLATFORM = listOf(
      "java.", "javax.", "jdk.", "sun.", "dalvik.", "libcore.", "android.", "androidx.", "com.android.", "kotlin.",
    )

    fun now(): RestartCall {
      val before = BrownfieldRuntime.generation
      val native = Thread.currentThread().stackTrace.filter { it.isNativeMethod }
      val frames = native.joinToString(",") { "${it.className.substringAfterLast('.')}.${it.methodName}" }
      val readsAsInside = native.any { frame -> PLATFORM.none { frame.className.startsWith(it) } }
      if (!readsAsInside) return RestartCall(called = false, deferred = false, generation = before, nativeFrames = frames)
      BrownfieldRuntime.restart()
      return RestartCall(called = true, deferred = BrownfieldRuntime.generation == before, generation = before, nativeFrames = frames)
    }
  }
}

class JournalHost : JournalProvider {
  /** When set, the next line that starts with `first` restarts the runtime from inside the `write` call. One shot. */
  var restartOn: String? = null

  /** What the one restart saw, or null before it happened. */
  var restart: RestartCall? = null

  override fun write(line: String) {
    DemoLog.line(line)
    val trigger = restartOn ?: return
    if (!line.startsWith(trigger)) return
    restartOn = null
    restart = RestartCall.now()
  }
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
  val journal = JournalHost()
  var shopProvision: Provision? = null

  fun provideAll() {
    try {
      shopProvision = Contracts.provide(Shop, shop)
      Contracts.provide(Journal, journal)
      Contracts.provide(Ticker, ticker)
      Contracts.provide(Versioned, VersionedHost())
      DemoLog.line("startup STEP host providers registered")
    } catch (error: Exception) {
      DemoLog.line("startup FAIL host providers: ${describe(error)}")
    }
  }
}
