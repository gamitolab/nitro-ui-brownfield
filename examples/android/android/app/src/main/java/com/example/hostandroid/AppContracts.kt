package com.example.hostandroid

import android.util.Log
import nitroui.brownfield.contract.AppServices
import nitroui.brownfield.contract.AppServicesProvider
import nitroui.brownfield.contract.Contracts
import nitroui.brownfield.contract.ProvidedValue

/**
 * The app's side of the contract `AppServices` (examples/surfaces/src/app.contract.ts). `nuib package` compiled the
 * contract into the AAR: the generated types and the library's API are in package `nitroui.brownfield.contract`.
 */
object AppServicesHost : AppServicesProvider {
  /** The value the `Counter` block shows; the embedded block's screen sets it. */
  override val messages = ProvidedValue(0.0)
  private var checkIns = 0

  /** A sync call: React waits for it while it renders the `Profile` surface. */
  override fun greeting(name: String): String = "Hello $name, from the native app"

  /** A Promise call: React's "Check in" button. Runs on the main thread. */
  override suspend fun checkIn(): String {
    checkIns += 1
    return "checked in $checkIns time${if (checkIns == 1) "" else "s"}"
  }

  /**
   * Provides the contract once, at launch, on the main thread: this is the app's first entry into the contract
   * library, which binds it. A host provider belongs to no screen and survives runtime restarts.
   */
  fun provide() {
    Log.i(HostApplication.TAG, "providing AppServices")
    Contracts.provide(AppServices, this)
  }
}
