package com.example.hostandroid

import androidx.test.ext.junit.runners.AndroidJUnit4
import nitroui.brownfield.contract.AppServices
import nitroui.brownfield.contract.ContractFailureReason
import nitroui.brownfield.contract.Contracts
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The first entry into the contract library, made off the main thread by [HostTestRunner] before the app's code
 * ran: the sync call failed with `WrongThread` and bound nothing, and the value listener, also added off the main
 * thread while unbound, was registered on the main thread. The contract works, and that listener hears the app's
 * value.
 */
@RunWith(AndroidJUnit4::class)
class FirstEntryTest {
  @Test
  fun firstEntryOffTheMainThreadFailsAndTheMainThreadBinds() {
    assumeTrue("runs without -e firstEntry promise", FirstEntry.mode == "sync")
    assertEquals("the first entry, off the main thread", "error:WrongThread", FirstEntry.result)
    assertEquals(ContractFailureReason.WrongThread, FirstEntry.reason)
    val greeting = Host.onMainValue { Contracts.consume(AppServices).greeting("Ada") }
    assertEquals("Hello Ada, from the native app", greeting)

    assertEquals("the listener added off the main thread while unbound", "registered", FirstEntry.listener)
    val next = Host.onMainValue { AppServicesHost.messages.value } + 1
    Host.onMain { AppServicesHost.messages.set(next) }
    Host.awaitTrue("the listener added off the main thread to hear $next") { FirstEntry.heard.contains(next) }
  }
}
