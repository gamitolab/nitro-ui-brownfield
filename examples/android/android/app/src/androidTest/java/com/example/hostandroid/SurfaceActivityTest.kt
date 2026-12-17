package com.example.hostandroid

import android.app.Dialog
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import nitroui.brownfield.BrownfieldRuntime
import nitroui.brownfield.BrownfieldRuntimeListener
import nitroui.brownfield.RuntimeState
import nitroui.brownfield.SurfaceActivity
import nitroui.brownfield.SurfaceDescriptor
import nitroui.brownfield.SurfaceFragment
import nitroui.brownfield.SurfaceHostView
import nitroui.brownfield.SurfaceState
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Surface activity and the runtime notifications, on a device: when a [SurfaceFragment] and a [SurfaceHostView] are
 * active, that an Activity-wide pause keeps the activation order while hiding or covering a host does not, and the
 * order of the listener's callbacks around a restart. Surfaces are pushed on [MainActivity]'s own back stack; the
 * re-creation cases use [RecreatedBlockActivity].
 */
@RunWith(AndroidJUnit4::class)
class SurfaceActivityTest {
  /** Records every runtime and activity callback, in order, as text. */
  private class Recorder : BrownfieldRuntimeListener {
    val events = mutableListOf<String>()

    override fun onRuntimeStateChanged(state: RuntimeState) {
      events.add("state ${state.javaClass.simpleName}")
    }

    override fun onRuntimeWillDestroy(generation: Long) {
      events.add("willDestroy $generation")
    }

    override fun onRuntimeReady(generation: Long) {
      events.add("ready $generation")
    }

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

  private fun activity(id: String): SurfaceActivity? = Host.onMainValue { BrownfieldRuntime.activity(id) }

  // Host.awaitTrue already runs its condition on the main thread: a condition must not call Host.onMain again.
  private fun awaitActive(what: String, id: String, active: Boolean) =
    Host.awaitTrue(what) { BrownfieldRuntime.activity(id)?.isActive == active }

  /** Lets the main thread finish what was posted to it: host commands and lifecycle callbacks. */
  private fun settle() {
    repeat(3) {
      InstrumentationRegistry.getInstrumentation().waitForIdleSync()
      Host.onMain {}
    }
  }

  /**
   * Pushes a surface on the Activity's back stack once the Activity is resumed. A fragment transaction committed
   * after the Activity saved its state throws ("Can not perform this action after onSaveInstanceState"), and on a
   * loaded emulator the Activity can be stopped for a moment around its launch. The check and the push run in one
   * main-thread turn, so the state cannot change between them.
   */
  private fun pushSurface(scenario: ActivityScenario<MainActivity>, count: Int): SurfaceFragment {
    val fragment = SurfaceFragment.newInstance(SurfaceDescriptor.create("Counter", mapOf("count" to count)))
    var pushed = false
    val deadline = System.currentTimeMillis() + 10_000L
    while (!pushed && System.currentTimeMillis() < deadline) {
      scenario.onActivity { activity ->
        val resumed = activity.lifecycle.currentState == Lifecycle.State.RESUMED
        if (resumed && !activity.supportFragmentManager.isStateSaved) {
          activity.push(fragment, "Counter $count")
          activity.supportFragmentManager.executePendingTransactions()
          pushed = true
        }
      }
      if (!pushed) Thread.sleep(100)
    }
    assertTrue("the Activity was not resumed in time to push surface $count", pushed)
    Host.awaitTrue("surface $count live") { fragment.state == SurfaceState.Live }
    return fragment
  }

  @Test
  fun fragment_isActive_whileResumedAndNotHidden() {
    ActivityScenario.launch(MainActivity::class.java).use { scenario ->
      val fragment = pushSurface(scenario, 101)
      val id = Host.onMainValue { fragment.descriptor.id }
      awaitActive("resumed fragment active", id, true)
      val first = activity(id)!!.activatedAt
      scenario.onActivity { it.supportFragmentManager.beginTransaction().hide(fragment).commitNow() }
      awaitActive("hidden fragment inactive", id, false)
      scenario.onActivity { it.supportFragmentManager.beginTransaction().show(fragment).commitNow() }
      awaitActive("shown fragment active", id, true)
      assertTrue("shown again is renumbered", activity(id)!!.activatedAt > first)
    }
  }

  @Test
  fun fragment_replaceWithBackStack_renumbersOnPop() {
    ActivityScenario.launch(MainActivity::class.java).use { scenario ->
      val below = pushSurface(scenario, 111)
      val belowId = Host.onMainValue { below.descriptor.id }
      awaitActive("first surface active", belowId, true)
      val first = activity(belowId)!!.activatedAt
      val above = pushSurface(scenario, 112)
      val aboveId = Host.onMainValue { above.descriptor.id }
      awaitActive("covered surface inactive", belowId, false)
      awaitActive("pushed surface active", aboveId, true)
      assertEquals("covered is not a state transition", SurfaceState.Live, Host.onMainValue { below.state })
      scenario.onActivity { it.supportFragmentManager.popBackStackImmediate() }
      awaitActive("popped-to surface active", belowId, true)
      assertTrue("a surface shown again is renumbered", activity(belowId)!!.activatedAt > first)
    }
  }

  @Test
  fun background_keepsOrder() {
    ActivityScenario.launch(MainActivity::class.java).use { scenario ->
      val fragment = pushSurface(scenario, 121)
      val id = Host.onMainValue { fragment.descriptor.id }
      awaitActive("active before background", id, true)
      val before = activity(id)!!
      // STARTED pauses the Activity as a whole, like going to the background or another Activity on top.
      scenario.moveToState(Lifecycle.State.STARTED)
      awaitActive("inactive in the background", id, false)
      scenario.moveToState(Lifecycle.State.RESUMED)
      awaitActive("active again", id, true)
      assertEquals("an Activity-wide pause keeps the order", before, activity(id))
    }
  }

  @Test
  fun rotation_keepsOrder() {
    ActivityScenario.launch(MainActivity::class.java).use { scenario ->
      val fragment = pushSurface(scenario, 131)
      val id = Host.onMainValue { fragment.descriptor.id }
      awaitActive("active before recreate", id, true)
      val before = activity(id)!!
      scenario.recreate()
      awaitActive("active after the first recreate", id, true)
      scenario.recreate()
      awaitActive("active after the second recreate", id, true)
      assertEquals("a configuration change keeps the order", before, activity(id))
    }
  }

  private fun recreatedBlock(scenario: ActivityScenario<RecreatedBlockActivity>): SurfaceHostView {
    var block: SurfaceHostView? = null
    scenario.onActivity { block = it.block }
    return checkNotNull(block) { "The screen shows no block." }
  }

  private fun activityEvents(id: String): List<String> =
    Host.onMainValue { recorder.events.filter { it.startsWith("activity $id ") } }

  /**
   * An Activity re-creation with a block built again with the same descriptor: the old view reads `closed` and says
   * nothing more, and the new view reports for the surface, which keeps its order. The id is heard twice, once
   * inactive when the old Activity pauses and once active when the new one resumes.
   */
  @Test
  fun recreation_sameDescriptor_newHostViewReports_andKeepsOrder() {
    val intent = RecreatedBlockActivity.intent(ApplicationProvider.getApplicationContext(), RecreatedBlockActivity.Mode.KEPT)
    ActivityScenario.launch<RecreatedBlockActivity>(intent).use { scenario ->
      Host.waitText("Block: live")
      val old = recreatedBlock(scenario)
      val id = Host.onMainValue { old.descriptor.id }
      awaitActive("active before the re-creation", id, true)
      val before = activity(id)!!
      Host.onMain { recorder.events.clear() }
      scenario.recreate()
      Host.waitText("Block: live")
      awaitActive("active after the re-creation", id, true)
      settle()
      assertEquals("the old view is closed", SurfaceState.Closed, Host.onMainValue { old.state })
      assertEquals("a re-creation keeps the order", before, activity(id))
      assertEquals(
        listOf("activity $id false ${before.activatedAt}", "activity $id true ${before.activatedAt}"),
        activityEvents(id),
      )
      // The old view no longer owns the surface: nothing it does reaches the surface's activity.
      Host.onMain {
        recorder.events.clear()
        old.visibility = View.GONE
        old.close()
      }
      settle()
      assertEquals("the old view changed nothing", before, activity(id))
      assertEquals(emptyList<String>(), activityEvents(id))
    }
  }

  /**
   * An Activity re-creation with a block built with a new descriptor: the surface the old view left is not shown by
   * any host, so it reads inactive until it is closed at the next re-creation, and the new surface is active.
   */
  @Test
  fun recreation_newDescriptor_leftSurfaceIsInactive_thenClosed() {
    val intent = RecreatedBlockActivity.intent(ApplicationProvider.getApplicationContext(), RecreatedBlockActivity.Mode.FRESH)
    ActivityScenario.launch<RecreatedBlockActivity>(intent).use { scenario ->
      Host.waitText("Block: live")
      val old = recreatedBlock(scenario)
      val oldId = Host.onMainValue { old.descriptor.id }
      awaitActive("active before the re-creation", oldId, true)
      val order = activity(oldId)!!.activatedAt
      scenario.recreate()
      Host.waitText("Block: live")
      val newId = Host.onMainValue { recreatedBlock(scenario).descriptor.id }
      awaitActive("the new surface active", newId, true)
      assertEquals("the old view is closed", SurfaceState.Closed, Host.onMainValue { old.state })
      assertEquals("the surface nobody shows is inactive", SurfaceActivity(isActive = false, activatedAt = order), activity(oldId))
      assertTrue("the new surface was activated later", activity(newId)!!.activatedAt > order)
      scenario.recreate()
      Host.waitText("Block: live")
      settle()
      assertNull("the surface nobody took over was closed", activity(oldId))
    }
  }

  @Test
  fun hostView_resumedAndVisible_isActive_gone_isInactive_closed_isNull() {
    ActivityScenario.launch(MainActivity::class.java).use { scenario ->
      var view: SurfaceHostView? = null
      scenario.onActivity { activity ->
        view = SurfaceHostView(activity, SurfaceDescriptor.create("Counter", mapOf("count" to 141)))
        view!!.id = View.generateViewId()
        activity.findViewById<ViewGroup>(android.R.id.content).addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 400))
      }
      Host.awaitTrue("block live") { view!!.state == SurfaceState.Live }
      val id = Host.onMainValue { view!!.descriptor.id }
      awaitActive("visible block active", id, true)
      Host.onMain { view!!.visibility = View.GONE }
      awaitActive("gone block inactive", id, false)
      Host.onMain { view!!.visibility = View.VISIBLE }
      awaitActive("visible again", id, true)
      Host.onMain { view!!.close() }
      settle()
      assertNull("a closed host leaves the registry", activity(id))
    }
  }

  @Test
  fun dialogOverSurface_staysActive() {
    ActivityScenario.launch(MainActivity::class.java).use { scenario ->
      val fragment = pushSurface(scenario, 151)
      val id = Host.onMainValue { fragment.descriptor.id }
      awaitActive("active before the dialog", id, true)
      val before = activity(id)
      var dialog: Dialog? = null
      scenario.onActivity { activity ->
        dialog = Dialog(activity)
        dialog!!.setContentView(View(activity), ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 400))
        dialog!!.show()
      }
      settle()
      assertEquals("a dialog over the surface leaves it active", before, activity(id))
      scenario.onActivity { dialog!!.dismiss() }
    }
  }

  @Test
  fun hostView_inFrameworkDialog_isActive() {
    ActivityScenario.launch(MainActivity::class.java).use { scenario ->
      var dialog: Dialog? = null
      var view: SurfaceHostView? = null
      scenario.onActivity { activity ->
        view = SurfaceHostView(activity, SurfaceDescriptor.create("Counter", mapOf("count" to 161)))
        view!!.id = View.generateViewId()
        dialog = Dialog(activity)
        dialog!!.setContentView(view!!, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 400))
        dialog!!.show()
        dialog!!.window!!.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, 600)
      }
      Host.awaitTrue("dialog block live") { view!!.state == SurfaceState.Live }
      awaitActive("dialog block active through the Activity's lifecycle", Host.onMainValue { view!!.descriptor.id }, true)
      scenario.onActivity { dialog!!.dismiss() }
    }
  }

  @Test
  fun willDestroy_beforeClose_onRestart_andGenerationIncrements() {
    ActivityScenario.launch(MainActivity::class.java).use { scenario ->
      pushSurface(scenario, 171)
      val generation = Host.onMainValue { BrownfieldRuntime.generation }
      Host.onMain {
        recorder.events.clear()
        BrownfieldRuntime.restart()
      }
      Host.awaitTrue("runtime ready again") { BrownfieldRuntime.state == RuntimeState.Ready }
      val lifecycle = Host.onMainValue { recorder.events.filter { it.startsWith("state") || it.startsWith("willDestroy") || it.startsWith("ready") } }
      assertEquals(
        listOf("willDestroy $generation", "state NotStarted", "state Booting", "state Booting", "state Ready", "ready ${generation + 1}"),
        lifecycle,
      )
      assertEquals(generation + 1, Host.onMainValue { BrownfieldRuntime.generation })
    }
  }
}
