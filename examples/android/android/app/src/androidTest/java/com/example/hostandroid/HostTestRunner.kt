package com.example.hostandroid

import android.app.Application
import android.os.Bundle
import android.os.Looper
import android.os.Process
import android.util.Log
import androidx.test.runner.AndroidJUnitRunner
import java.util.concurrent.CountDownLatch
import kotlin.coroutines.Continuation
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.startCoroutine
import nitroui.brownfield.contract.AppServices
import nitroui.brownfield.contract.ContractException
import nitroui.brownfield.contract.ContractFailureReason
import nitroui.brownfield.contract.Contracts
import nitroui.brownfield.contract.CounterReport
import nitroui.brownfield.contract.ValueSubscription

/**
 * The instrumented tests' runner. Before the app's `Application.onCreate` runs (which provides `AppServices` on the
 * main thread and so binds the contract library), it enters the contract library from another thread. `am instrument`
 * starts a fresh app process for every run and calls this before any test and before the app's own code, and the
 * library has no manifest provider, so these are the first entries into it in the process.
 *
 * - By default ([FirstEntryTest]): a sync call, which must run on the main thread, then, still unbound, a value
 *   listener, which the library hands to the main thread and registers there.
 * - With the argument `firstEntry promise` ([FirstEntryPromiseTest], run on its own with
 *   `-e firstEntry promise`): only a Promise call to a contract React provides, which the library hands to the main
 *   thread through the binding's `post`; it binds there and settles.
 */
class HostTestRunner : AndroidJUnitRunner() {
  override fun onCreate(arguments: Bundle?) {
    FirstEntry.mode = arguments?.getString("firstEntry") ?: "sync"
    super.onCreate(arguments)
  }

  override fun callApplicationOnCreate(app: Application) {
    check(Looper.myLooper() == Looper.getMainLooper())
    if (FirstEntry.mode == "promise") promiseFirst() else syncFirst()
    super.callApplicationOnCreate(app)
    Log.i(FirstEntry.TAG, "pid ${Process.myPid()}: Application.onCreate returned")
  }

  private fun syncFirst() {
    val thread = Thread {
      FirstEntry.result = try {
        "value:" + Contracts.consume(AppServices).greeting("first entry")
      } catch (error: ContractException) {
        FirstEntry.reason = error.reason
        "error:${error.reason}"
      } catch (error: Throwable) {
        "thrown:$error"
      }
    }
    thread.start()
    thread.join(5_000)
    val listening = Thread {
      FirstEntry.listener = try {
        FirstEntry.subscription = Contracts.consume(AppServices).messages.addListener { FirstEntry.heard.add(it) }
        "registered"
      } catch (error: ContractException) {
        "error:${error.reason}"
      } catch (error: Throwable) {
        "thrown:$error"
      }
    }
    listening.start()
    listening.join(5_000)
    Log.i(FirstEntry.TAG, "pid ${Process.myPid()}: first entry off the main thread, before Application.onCreate -> ${FirstEntry.result}; listener off the main thread -> ${FirstEntry.listener}")
  }

  private fun promiseFirst() {
    val thread = Thread {
      FirstEntry.promiseThread = Thread.currentThread().name
      val call: suspend () -> String = { Contracts.consume(CounterReport).describeLater() }
      call.startCoroutine(Continuation(EmptyCoroutineContext) { result ->
        FirstEntry.promiseReason = (result.exceptionOrNull() as? ContractException)?.reason
        FirstEntry.promise = result.fold({ "value:$it" }, { if (it is ContractException) "error:${it.reason}" else "thrown:$it" })
        FirstEntry.promiseSettledOnMain = Looper.myLooper() == Looper.getMainLooper()
        Log.i(FirstEntry.TAG, "pid ${Process.myPid()}: the Promise call settled -> ${FirstEntry.promise} (on the main thread: ${FirstEntry.promiseSettledOnMain})")
        FirstEntry.promiseSettled.countDown()
      })
    }
    thread.start()
    thread.join(5_000)
    Log.i(FirstEntry.TAG, "pid ${Process.myPid()}: first entry off the main thread, before Application.onCreate: Promise call made -> settled at once: ${FirstEntry.promise ?: "no"}")
  }
}

/** What [HostTestRunner] saw at the first entries. */
object FirstEntry {
  const val TAG = "HostAndroidFirstEntry"
  @Volatile var mode: String = "sync"
  @Volatile var result: String? = null
  @Volatile var reason: ContractFailureReason? = null
  @Volatile var listener: String? = null
  @Volatile var subscription: ValueSubscription? = null
  val heard: MutableList<Double> = java.util.Collections.synchronizedList(mutableListOf())
  @Volatile var promiseThread: String? = null
  @Volatile var promise: String? = null
  @Volatile var promiseReason: ContractFailureReason? = null
  @Volatile var promiseSettledOnMain: Boolean? = null
  val promiseSettled = CountDownLatch(1)
}
