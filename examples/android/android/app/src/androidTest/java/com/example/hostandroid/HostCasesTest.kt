package com.example.hostandroid

import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import nitroui.brownfield.SurfaceDescriptor
import nitroui.brownfield.SurfaceFragment
import nitroui.brownfield.SurfaceState

/**
 * The example app's two screens: a full-screen surface on the native back stack and an embedded block whose props
 * the native screen changes, plus what survives an Activity re-creation. React content is found by its text (labels
 * are TextViews); surface states are read from the hosts.
 */
@RunWith(AndroidJUnit4::class)
class HostCasesTest {
  @Before
  fun healthyRuntime() = Host.ensureHealthyRuntime()

  private fun surfaceFragment(activity: MainActivity): SurfaceFragment? =
    activity.supportFragmentManager.findFragmentById(R.id.main_content) as? SurfaceFragment

  /** A native screen pushes a full-screen React surface on the native back stack; back pops it and closes it. */
  @Test
  fun fullScreenSurfaceOnNativeBackStack() {
    ActivityScenario.launch(MainActivity::class.java).use { scenario ->
      Host.click("Full-screen React surface")
      Host.waitText("Profile of Ada")
      Host.waitText("React full-screen surface")
      var fragment: SurfaceFragment? = null
      scenario.onActivity { fragment = surfaceFragment(it) }
      assertNotNull("a SurfaceFragment is on top of the back stack", fragment)
      val surface = fragment!!
      Host.awaitTrue("the surface to be live") { surface.state == SurfaceState.Live }
      assertEquals("Profile", surface.descriptor.name)
      Host.device.pressBack()
      Host.waitText("Native menu")
      Host.waitGone("Profile of Ada")
      Host.waitText("Native Android app")
      assertFalse("the popped title is gone", Host.isShown("Profile (React)"))
      Host.awaitTrue("the popped surface to close") { surface.state == SurfaceState.Closed }
    }
  }

  /** A native stepper changes the props of an embedded React block. */
  @Test
  fun embeddedBlockFollowsNativeProps() {
    ActivityScenario.launch(EmbeddedBlockActivity::class.java).use { scenario ->
      Host.waitText("Native count: 0")
      Host.waitText("Block: live")
      repeat(3) { Host.click("+") }
      Host.waitText("Native count: 3")
      Host.click("−")
      Host.waitText("Native count: 2")
      scenario.onActivity { activity ->
        assertEquals(SurfaceState.Live, activity.block.state)
        // The generated factory types `number` as Double (props are JSON).
        assertEquals(2.0, activity.block.descriptor.props["count"])
      }
    }
  }

  /**
   * An Activity re-creation keeps the block's id and latest props. Real process death cannot run
   * here (killing the process kills the test); the fragment arguments below are what it restores.
   */
  @Test
  fun recreationKeepsDescriptorAndProps() {
    ActivityScenario.launch(EmbeddedBlockActivity::class.java).use { scenario ->
      Host.waitText("Block: live")
      Host.click("+")
      Host.click("+")
      Host.waitText("Native count: 2")
      var before: SurfaceDescriptor? = null
      scenario.onActivity { before = it.block.descriptor }
      scenario.recreate()
      Host.waitText("Native count: 2")
      Host.waitText("Block: live")
      scenario.onActivity { activity ->
        assertEquals(before, activity.block.descriptor)
        assertEquals(SurfaceState.Live, activity.block.state)
      }
    }
  }

  /** A pushed surface keeps its latest props in its arguments, which is what process death restores. */
  @Test
  fun fragmentArgumentsHoldTheLatestProps() {
    ActivityScenario.launch(MainActivity::class.java).use { scenario ->
      Host.click("Full-screen React surface")
      Host.waitText("Profile of Ada")
      var surface: SurfaceFragment? = null
      scenario.onActivity { surface = surfaceFragment(it) }
      Host.onMain { surface!!.updateProps(mapOf("userName" to "Grace")) }
      Host.waitText("Profile of Grace")
      val saved = Host.onMainValue { SurfaceDescriptor.fromBundle(surface!!.requireArguments()) }
      assertEquals(surface!!.descriptor, saved)
      assertEquals("Grace", saved.props["userName"])
    }
  }

  /** Taps the surface's "Open link" control: the native link target opens, and back in the surface the call has resolved. */
  private fun openLinkAndReturn() {
    Host.click("Open link")
    if (!Host.appears("Link target: nuib-example://link")) {
      fail("The link target did not open; the surface shows \"${Host.textStartingWith("Link: ")}\".")
    }
    Host.device.pressBack()
    Host.waitText("Link: opened")
  }

  /**
   * A surface opens a URL with `Linking.openURL` (nitro-links) in an Activity that is not a NitroActivity: from the
   * embedded block, again after that Activity is re-created, and from a surface in a second Activity.
   */
  @Test
  fun surfaceOpensLink() {
    ActivityScenario.launch(EmbeddedBlockActivity::class.java).use { scenario ->
      Host.waitText("Block: live")
      openLinkAndReturn()
      // The runtime outlives the Activity, so the re-created block still shows "Link: opened"; the link target
      // opening again is what proves the call works from the new Activity.
      scenario.recreate()
      Host.waitText("Block: live")
      openLinkAndReturn()
    }
    ActivityScenario.launch(MainActivity::class.java).use {
      Host.click("Full-screen React surface")
      Host.waitText("Profile of Ada")
      openLinkAndReturn()
    }
  }
}
