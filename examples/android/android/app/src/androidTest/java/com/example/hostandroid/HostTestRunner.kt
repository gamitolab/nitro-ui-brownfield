package com.example.hostandroid

import android.app.Application
import android.os.Looper
import android.os.Process
import android.util.Log
import androidx.test.runner.AndroidJUnitRunner
import nitroui.brownfield.contract.AppServices
import nitroui.brownfield.contract.ContractException
import nitroui.brownfield.contract.ContractFailureReason
import nitroui.brownfield.contract.Contracts
import nitroui.brownfield.contract.ValueSubscription

/**
 * The instrumented tests' runner. Before the app's `Application.onCreate` runs (which provides `AppServices` on the
 * main thread and so binds the contract library), it enters the contract library once from another thread: a sync
 * call. `am instrument` starts a fresh app process for every run and calls this before any test and before the
 * app's own code, and the library has no manifest provider, so this is the first entry into it in the process.
 * [FirstEntryTest] checks what it recorded.
 */
class HostTestRunner : AndroidJUnitRunner() {
  override fun callApplicationOnCreate(app: Application) {
    check(Looper.myLooper() == Looper.getMainLooper())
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
    super.callApplicationOnCreate(app)
    Log.i(FirstEntry.TAG, "pid ${Process.myPid()}: Application.onCreate returned")
  }
}

/** What [HostTestRunner] saw at the first entry. */
object FirstEntry {
  const val TAG = "HostAndroidFirstEntry"
  @Volatile var result: String? = null
  @Volatile var reason: ContractFailureReason? = null
  @Volatile var listener: String? = null
  @Volatile var subscription: ValueSubscription? = null
  val heard: MutableList<Double> = java.util.Collections.synchronizedList(mutableListOf())
}
