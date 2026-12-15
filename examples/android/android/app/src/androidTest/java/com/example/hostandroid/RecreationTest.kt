package com.example.hostandroid

import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import nitroui.brownfield.SurfaceHostView
import nitroui.brownfield.SurfaceState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * What an embedded block does when the system re-creates its Activity (issue #15). "Mounted blocks" is counted in
 * JavaScript by the surface itself, so it also counts a surface that no host shows.
 */
@RunWith(AndroidJUnit4::class)
class RecreationTest {
  @Before
  fun healthyRuntime() = Host.ensureHealthyRuntime()

  private fun launch(mode: RecreatedBlockActivity.Mode, leaveOnClosed: Boolean = false): ActivityScenario<RecreatedBlockActivity> =
    ActivityScenario.launch(RecreatedBlockActivity.intent(ApplicationProvider.getApplicationContext(), mode, leaveOnClosed))

  /** Two taps on the surface's own control, each seen by React before the next. */
  private fun tapTwice() {
    Host.click("Tap")
    Host.waitText("React taps: 1")
    Host.click("Tap")
    Host.waitText("React taps: 2")
  }

  private fun block(scenario: ActivityScenario<RecreatedBlockActivity>): SurfaceHostView {
    var block: SurfaceHostView? = null
    scenario.onActivity { block = it.block }
    return checkNotNull(block) { "The screen shows no block." }
  }

  /**
   * The screen builds its block with a new descriptor each time. Each re-creation leaves the earlier block's host
   * closed, and the surfaces nobody shows do not pile up: the one on screen, and at most the one the screen had
   * before its last re-creation.
   */
  @Test
  fun aBlockBuiltWithANewDescriptorDoesNotStayMountedAfterRecreation() {
    launch(RecreatedBlockActivity.Mode.FRESH).use { scenario ->
      Host.waitText("Block: live")
      Host.waitText("Mounted blocks: 1")
      val earlier = mutableListOf(block(scenario))
      repeat(3) {
        scenario.recreate()
        Host.waitText("Block: live")
        val current = block(scenario)
        assertNotSame(earlier.last(), current)
        earlier += current
      }
      val mounted = checkNotNull(Host.textStartingWith("Mounted blocks: ")).removePrefix("Mounted blocks: ").toInt()
      assertTrue("$mounted surfaces are mounted after 3 re-creations of a screen that shows one", mounted <= 2)
      for (host in earlier.dropLast(1)) assertEquals("an earlier block's host", SurfaceState.Closed, Host.onMainValue { host.state })
    }
  }

  /** The screen keeps its descriptor: the new block is the same surface, with the state React held. */
  @Test
  fun aBlockBuiltWithTheSameDescriptorKeepsItsReactState() {
    launch(RecreatedBlockActivity.Mode.KEPT).use { scenario ->
      Host.waitText("Block: live")
      tapTwice()
      val before = block(scenario)
      scenario.recreate()
      Host.waitText("Block: live")
      Host.waitText("React taps: 2")
      Host.waitText("Mounted blocks: 1")
      assertNotSame(before, block(scenario))
      assertEquals(Host.onMainValue { before.descriptor.id }, Host.onMainValue { block(scenario).descriptor.id })
    }
  }

  /** The same, when the re-created screen builds the block later, after a tap. */
  @Test
  fun aBlockBuiltLateWithTheSameDescriptorKeepsItsReactState() {
    launch(RecreatedBlockActivity.Mode.LATE).use { scenario ->
      Host.waitText("Block: live")
      tapTwice()
      scenario.recreate()
      Host.waitText("Show block")
      Host.device.waitForIdle()
      Host.click("Show block")
      Host.waitText("Block: live")
      Host.waitText("React taps: 2")
      Host.waitText("Mounted blocks: 1")
    }
  }

  /**
   * Many apps leave a screen when its surface reports `closed`. A re-creation must not look like that to them: the
   * screen is still there afterwards, with its surface live and the state React held.
   */
  @Test
  fun aScreenThatFinishesWhenItsBlockClosesSurvivesARecreation() {
    launch(RecreatedBlockActivity.Mode.KEPT, leaveOnClosed = true).use { scenario ->
      Host.waitText("Block: live")
      Host.click("Tap")
      Host.waitText("React taps: 1")
      scenario.recreate()
      Host.waitText("Block: live")
      Host.waitText("React taps: 1")
      scenario.onActivity { assertFalse("the screen finished itself during the re-creation", it.isFinishing) }
    }
  }

  /** The same with a full-screen fragment that the screen pops when it reports `closed`. */
  @Test
  fun aScreenThatPopsItsFragmentWhenItClosesSurvivesARecreation() {
    launch(RecreatedBlockActivity.Mode.FRAGMENT, leaveOnClosed = true).use { scenario ->
      Host.waitText("Block: live")
      Host.click("Tap")
      Host.waitText("React taps: 1")
      scenario.recreate()
      Host.waitText("Block: live")
      Host.waitText("React taps: 1")
      scenario.onActivity { assertEquals("the fragment was popped during the re-creation", 1, it.supportFragmentManager.backStackEntryCount) }
    }
  }
}
