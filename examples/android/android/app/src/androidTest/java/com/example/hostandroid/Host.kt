package com.example.hostandroid

import android.view.View
import android.view.ViewGroup
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import java.util.regex.Pattern
import org.junit.Assert.assertNotNull
import org.junit.Assert.fail
import nitroui.brownfield.BrownfieldRuntime
import nitroui.brownfield.RuntimeState

/** Helpers shared by the instrumented tests of the example app. */
object Host {
  private const val TIMEOUT_MS = 10_000L

  val device: UiDevice
    get() = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())

  fun onMain(block: () -> Unit) = InstrumentationRegistry.getInstrumentation().runOnMainSync(block)

  fun <T> onMainValue(block: () -> T): T {
    var value: T? = null
    onMain { value = block() }
    @Suppress("UNCHECKED_CAST")
    return value as T
  }

  /** Waits for a view whose text is exactly [text]. React labels are TextViews, so UiAutomator sees them. */
  fun waitText(text: String): UiObject2 {
    val found = device.wait(Until.findObject(By.text(text)), TIMEOUT_MS)
    assertNotNull("Timed out waiting for the text \"$text\".", found)
    return found
  }

  fun waitTextMatching(pattern: String): UiObject2 {
    val found = device.wait(Until.findObject(By.text(Pattern.compile(pattern))), TIMEOUT_MS)
    assertNotNull("Timed out waiting for text matching /$pattern/.", found)
    return found
  }

  fun waitGone(text: String) {
    val gone = device.wait(Until.gone(By.text(text)), TIMEOUT_MS)
    if (gone != true) fail("The text \"$text\" is still shown.")
  }

  fun isShown(text: String): Boolean = device.hasObject(By.text(text))

  /** Waits for a view whose text is exactly [text] and says whether it appeared. */
  fun appears(text: String): Boolean = device.wait(Until.hasObject(By.text(text)), TIMEOUT_MS) == true

  /** The text of the first view whose text starts with [prefix], or null. */
  fun textStartingWith(prefix: String): String? = device.findObject(By.textStartsWith(prefix))?.text

  fun click(text: String) {
    waitText(text).click()
    device.waitForIdle()
  }

  fun awaitTrue(what: String, condition: () -> Boolean) {
    val instrumentation = InstrumentationRegistry.getInstrumentation()
    val deadline = System.currentTimeMillis() + TIMEOUT_MS
    while (System.currentTimeMillis() < deadline) {
      instrumentation.waitForIdleSync()
      if (onMainValue(condition)) return
      Thread.sleep(50)
    }
    fail("Timed out waiting for $what.")
  }

  /**
   * Replaces a failed runtime, so a test starts from a healthy app, and closes the system's "isn't responding"
   * dialog, which a freshly booted emulator shows over the app and which hides the app from UiAutomator.
   */
  fun ensureHealthyRuntime() {
    device.findObject(By.text("Wait"))?.let { wait ->
      wait.click()
      device.waitForIdle()
    }
    onMain {
      if (BrownfieldRuntime.state is RuntimeState.Failed) BrownfieldRuntime.restart()
    }
  }

  fun <T : View> findViews(root: View, type: Class<T>, into: MutableList<T> = mutableListOf()): List<T> {
    if (type.isInstance(root)) into.add(type.cast(root)!!)
    if (root is ViewGroup) for (index in 0 until root.childCount) findViews(root.getChildAt(index), type, into)
    return into
  }
}
