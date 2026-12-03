package dev.nitroui.brownfield.viewer

import android.app.Activity
import android.content.Intent
import android.view.View
import android.widget.CompoundButton
import android.widget.TextView
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.assertNotNull
import org.junit.Assert.fail

/**
 * Helpers of the viewer's instrumented tests. They run in the viewer's own process against a rendered project
 * (scripts/render.ts <project> <dir>): the viewer's views are reached by their tags (the iOS viewer's
 * accessibility identifiers), the React content through UiAutomator (React labels are TextViews).
 */
object Viewer {
  const val TIMEOUT_MS = 15_000L

  val instrumentation get() = InstrumentationRegistry.getInstrumentation()
  val device: UiDevice get() = UiDevice.getInstance(instrumentation)

  fun <T> onMain(block: () -> T): T {
    if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) return block()
    var value: Any? = null
    instrumentation.runOnMainSync { value = block() }
    @Suppress("UNCHECKED_CAST")
    return value as T
  }

  fun openSurface(name: String): ActivityScenario<SurfaceActivity> =
    ActivityScenario.launch(Intent(instrumentation.targetContext, SurfaceActivity::class.java).putExtra(SurfaceActivity.EXTRA_NAME, name))

  fun <A : Activity> activity(scenario: ActivityScenario<A>): A {
    var found: A? = null
    scenario.onActivity { found = it }
    return found!!
  }

  fun view(activity: Activity, tag: String): View {
    val view = onMain { activity.window.decorView.findViewWithTag<View>(tag) }
    assertNotNull("no view tagged $tag", view)
    return view
  }

  fun text(activity: Activity, tag: String): String = onMain { (view(activity, tag) as TextView).text.toString() }

  fun click(activity: Activity, tag: String) {
    val target = view(activity, tag)
    onMain { target.performClick() }
    instrumentation.waitForIdleSync()
  }

  fun type(activity: Activity, tag: String, value: String) {
    val target = view(activity, tag) as TextView
    onMain { target.text = value }
  }

  fun check(activity: Activity, tag: String, checked: Boolean) {
    val target = view(activity, tag) as CompoundButton
    onMain { target.isChecked = checked }
    instrumentation.waitForIdleSync()
  }

  fun awaitTrue(what: String, timeout: Long = TIMEOUT_MS, condition: () -> Boolean) {
    val deadline = System.currentTimeMillis() + timeout
    while (System.currentTimeMillis() < deadline) {
      instrumentation.waitForIdleSync()
      if (onMain(condition)) return
      Thread.sleep(50)
    }
    fail("Timed out waiting for $what.")
  }

  fun awaitText(activity: Activity, tag: String, expected: String) {
    var last = ""
    try {
      awaitTrue("$tag == \"$expected\"") { text(activity, tag).also { last = it } == expected }
    } catch (error: AssertionError) {
      throw AssertionError("$tag is \"$last\", expected \"$expected\"", error)
    }
  }

  /** Waits until React shows a label with exactly [text]. */
  fun waitReact(text: String, timeout: Long = TIMEOUT_MS) {
    assertNotNull("Timed out waiting for the React text \"$text\".", device.wait(Until.findObject(By.text(text)), timeout))
  }

  fun reactCount(text: String): Int = device.findObjects(By.text(text)).size

  /**
   * A schema that gives Profile every admitted kind (as the iOS viewer's tests do): the project's sources may only
   * gain presets, and its props are strings and numbers. The surface ignores the props it does not use.
   */
  val everyKind =
    """
    {"schema":"nuib.viewer/1","artifact":{"name":"HostUI","version":"0.1.0"},"contractHash":"test","surfaces":[
      {"name":"Profile","initialProps":{"userName":"","limit":0,"compact":false,"tags":[]},"presets":[],"fields":[
        {"key":"userName","label":"userName","optional":false,"control":{"kind":"text"}},
        {"key":"filter","label":"filter","optional":true,"control":{"kind":"picker","type":"Filter","options":["lastMonth","all"]}},
        {"key":"limit","label":"limit","optional":false,"control":{"kind":"number"}},
        {"key":"compact","label":"compact","optional":false,"control":{"kind":"toggle"}},
        {"key":"address","label":"address","optional":true,"control":{"kind":"section","type":"Address","fields":[
          {"key":"street","label":"street","optional":false,"control":{"kind":"text"}},
          {"key":"zip","label":"zip","optional":true,"control":{"kind":"text"}}]}},
        {"key":"tags","label":"tags","optional":false,"control":{"kind":"list","element":{"kind":"text"}}}
      ]}],
      "problems":[{"file":"src/surfaces/Wizard.presets.json","path":"presets[0].props.step","reason":"unknown property"}]}
    """.trimIndent()
}
