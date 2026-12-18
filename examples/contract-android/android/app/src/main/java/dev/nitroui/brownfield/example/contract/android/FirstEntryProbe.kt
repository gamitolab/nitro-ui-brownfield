package dev.nitroui.brownfield.example.contract.android

import android.os.Process
import android.util.Log
import kotlin.coroutines.Continuation
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.startCoroutine
import nitroui.brownfield.contract.Contracts
import nitroui.brownfield.contract.Order
import nitroui.brownfield.contract.Orders

/**
 * Scenario `first-entry-promise`: a host that only consumes what React provides makes the process's first entry
 * into the contract library from a background thread, with a Promise call (`Orders.summarize`, which the bundle
 * provides at module level). [start] runs at the top of `DemoApplication.onCreate`, before the host's providers and
 * before the runtime is configured, so nothing has entered the library yet; it waits for the background thread to
 * make its call before it returns. The scenario reads [outcome] later.
 */
object FirstEntryProbe {
  /** `value:<summary>` or `error:<reason>`; null until the call settled. */
  @Volatile var outcome: String? = null

  /** Whether the background thread had made its call when [start] returned. */
  @Volatile var enteredFirst = false

  fun start() {
    val thread = Thread {
      val call: suspend () -> Any = { Contracts.consume(Orders).summarize(Order(id = "FIRST", total = 1.0, items = listOf("tea"))) }
      call.startCoroutine(Continuation(EmptyCoroutineContext) { result ->
        outcome = result.fold({ "value:$it" }, { "error:${reasonName(it)}" })
        Log.i(DemoLog.TAG, "${DemoLog.PREFIX} first-entry-promise STEP the call settled -> $outcome")
      })
    }
    thread.start()
    // The call is made at once on that thread: it either settles there or hands its work to the main thread and
    // the thread ends. Either way the entry happened before this returns.
    thread.join(5_000)
    enteredFirst = !thread.isAlive
    Log.i(DemoLog.TAG, "${DemoLog.PREFIX} first-entry-promise STEP pid ${Process.myPid()}: background call made before any other entry -> $enteredFirst")
  }
}
