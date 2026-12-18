package com.example.hostandroid

import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import nitroui.brownfield.contract.Contracts
import nitroui.brownfield.contract.CounterReport
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The contracts of examples/surfaces (`src/app.contract.ts`), compiled into the AAR, in both directions: React calls
 * the app's `AppServices` provider, the app calls the `CounterReport` provider of the `Counter` block, and a value the
 * app sets reaches React. React content is found by its text.
 */
@RunWith(AndroidJUnit4::class)
class ContractTest {
  @Before
  fun healthyRuntime() = Host.ensureHealthyRuntime()

  /** React calls the app: a sync call while it renders (the greeting), then a Promise call from a React button. */
  @Test
  fun reactCallsTheApp() {
    ActivityScenario.launch(MainActivity::class.java).use {
      Host.click("Full-screen React surface")
      Host.waitText("Profile of Ada")
      Host.waitText("Hello Ada, from the native app")
      Host.waitText("Check-in: not checked in")
      Host.click("Check in")
      Host.waitTextMatching("Check-in: checked in \\d+ times?")
    }
  }

  /** The app calls React: through the screen's native button, and directly; both get what the block renders now. */
  @Test
  fun appCallsTheBlock() {
    ActivityScenario.launch(EmbeddedBlockActivity::class.java).use { scenario ->
      Host.waitText("Block: live")
      repeat(3) { Host.click("+") }
      Host.waitText("Native count: 3")
      Host.click("Ask the block")
      Host.waitText("Block says: React count: 3")
      assertEquals("React count: 3", Host.onMainValue { Contracts.consume(CounterReport).describe() })
      scenario.onActivity { assertEquals("Block says: React count: 3", it.answerLabel.text.toString()) }
    }
  }

  /** A value the app sets reaches the block, which re-renders with it. */
  @Test
  fun appValueReachesTheBlock() {
    ActivityScenario.launch(EmbeddedBlockActivity::class.java).use {
      Host.waitText("Block: live")
      val start = Host.onMainValue { AppServicesHost.messages.value }.toInt()
      Host.waitText("Messages: $start")
      Host.click("Add a message")
      Host.waitText("Messages: ${start + 1}")
      Host.click("Add a message")
      Host.click("Add a message")
      Host.waitText("Messages: ${start + 3}")
    }
  }
}
