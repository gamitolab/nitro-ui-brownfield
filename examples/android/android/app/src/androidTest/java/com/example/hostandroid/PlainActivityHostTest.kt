package com.example.hostandroid

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.view.View
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import nitroui.brownfield.BrownfieldRuntime
import nitroui.brownfield.BrownfieldRuntimeListener
import nitroui.brownfield.SurfaceActivity
import nitroui.brownfield.SurfaceHostView
import nitroui.brownfield.SurfaceState
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * A [SurfaceHostView] in a plain `android.app.Activity` (no `FragmentActivity`, no view-tree `LifecycleOwner`): it
 * follows the Activity with the same rules as in a `FragmentActivity`. The Activity, `PlainHostActivity`, is declared
 * in the debug build only, so these tests are skipped against a release build (`-PhostTestBuildType=release`).
 */
@RunWith(AndroidJUnit4::class)
class PlainActivityHostTest {
  private class Recorder : BrownfieldRuntimeListener {
    val events = mutableListOf<String>()

    override fun onSurfaceActivityChanged(surfaceId: String, activity: SurfaceActivity?) {
      events.add("activity $surfaceId ${activity?.isActive} ${activity?.activatedAt}")
    }
  }

  private val recorder = Recorder()

  @Before
  fun healthyRuntime() {
    Host.ensureHealthyRuntime()
    Host.onMain { BrownfieldRuntime.addListener(recorder) }
  }

  @After
  fun removeRecorder() = Host.onMain { BrownfieldRuntime.removeListener(recorder) }

  /** Launches `PlainHostActivity` by name: the class is not in a release build. */
  private fun launchPlainHost(count: Int): ActivityScenario<Activity> {
    val context = ApplicationProvider.getApplicationContext<Context>()
    val intent = Intent().setClassName(context, "com.example.hostandroid.PlainHostActivity").putExtra("count", count)
    assumeTrue("PlainHostActivity is declared in the debug build only", context.packageManager.resolveActivity(intent, 0) != null)
    return ActivityScenario.launch(intent)
  }

  private fun block(scenario: ActivityScenario<Activity>): SurfaceHostView {
    var block: SurfaceHostView? = null
    scenario.onActivity { block = Host.findViews(it.window.decorView, SurfaceHostView::class.java).single() }
    return checkNotNull(block)
  }

  private fun activity(id: String): SurfaceActivity? = Host.onMainValue { BrownfieldRuntime.activity(id) }

  private fun awaitActive(what: String, id: String, active: Boolean) =
    Host.awaitTrue(what) { BrownfieldRuntime.activity(id)?.isActive == active }

  /** The last activity the listener heard for [id] is what [BrownfieldRuntime.activity] returns. */
  private fun assertListenerAgrees(id: String) {
    val current = activity(id)
    val last = Host.onMainValue { recorder.events.lastOrNull { it.startsWith("activity $id ") } }
    assertEquals("the listener and BrownfieldRuntime.activity agree", "activity $id ${current?.isActive} ${current?.activatedAt}", last)
  }

  @Test
  fun plainActivity_isActiveWhileResumed_coveredKeepsOrder_goneRenumbers() {
    launchPlainHost(181).use { scenario ->
      val view = block(scenario)
      Host.awaitTrue("block live") { view.state == SurfaceState.Live }
      val id = Host.onMainValue { view.descriptor.id }
      awaitActive("a block in a resumed plain Activity is active", id, true)
      val first = activity(id)!!
      assertTrue("an active surface has an order", first.activatedAt > 0L)
      assertListenerAgrees(id)

      // Another Activity on top pauses the whole Activity: inactive, order kept.
      val instrumentation = InstrumentationRegistry.getInstrumentation()
      val monitor = instrumentation.addMonitor(LinkTargetActivity::class.java.name, null, false)
      scenario.onActivity { it.startActivity(Intent(it, LinkTargetActivity::class.java)) }
      val cover = checkNotNull(instrumentation.waitForMonitorWithTimeout(monitor, 10_000L)) { "The covering Activity did not start." }
      instrumentation.removeMonitor(monitor)
      awaitActive("covered by another Activity: inactive", id, false)
      assertEquals(SurfaceActivity(isActive = false, activatedAt = first.activatedAt), activity(id))
      assertListenerAgrees(id)
      Host.onMain { cover.finish() }
      awaitActive("uncovered: active again", id, true)
      assertEquals("an Activity-wide pause keeps the order", first, activity(id))
      assertListenerAgrees(id)

      // Hiding the view is not Activity-wide: shown again, the surface is renumbered.
      Host.onMain { view.visibility = View.GONE }
      awaitActive("a gone block is inactive", id, false)
      Host.onMain { view.visibility = View.VISIBLE }
      awaitActive("visible again", id, true)
      assertTrue("shown again is renumbered", activity(id)!!.activatedAt > first.activatedAt)
      assertListenerAgrees(id)
    }
  }

  /**
   * A plain Activity has no `ViewModelStoreOwner`, so the session cannot outlive the view: a re-creation closes the old
   * view's surface, and the new view opens its own, which is active.
   */
  @Test
  fun plainActivity_recreation_closesTheOldView_andTheNewViewIsActive() {
    launchPlainHost(191).use { scenario ->
      val old = block(scenario)
      Host.awaitTrue("block live") { old.state == SurfaceState.Live }
      scenario.recreate()
      val new = block(scenario)
      assertNotSame("the Activity was re-created", old, new)
      Host.awaitTrue("the old view closed") { old.state == SurfaceState.Closed }
      Host.awaitTrue("the new block live") { new.state == SurfaceState.Live }
      awaitActive("the new block is active", Host.onMainValue { new.descriptor.id }, true)
    }
  }
}
