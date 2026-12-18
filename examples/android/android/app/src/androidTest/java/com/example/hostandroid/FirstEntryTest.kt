package com.example.hostandroid

import androidx.test.ext.junit.runners.AndroidJUnit4
import nitroui.brownfield.contract.AppServices
import nitroui.brownfield.contract.ContractFailureReason
import nitroui.brownfield.contract.Contracts
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The first entry into the contract library, made off the main thread by [HostTestRunner] before the app's code
 * ran, failed with `WrongThread` and bound nothing; the app's own entry on the main thread then bound the library,
 * and the contract works.
 */
@RunWith(AndroidJUnit4::class)
class FirstEntryTest {
  @Test
  fun firstEntryOffTheMainThreadFailsAndTheMainThreadBinds() {
    assertEquals("the first entry, off the main thread", "error:WrongThread", FirstEntry.result)
    assertEquals(ContractFailureReason.WrongThread, FirstEntry.reason)
    val greeting = Host.onMainValue { Contracts.consume(AppServices).greeting("Ada") }
    assertEquals("Hello Ada, from the native app", greeting)
  }
}
