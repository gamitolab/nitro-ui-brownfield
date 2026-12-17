// The library defers a restart or configuration asked from inside a JavaScript call. These cases pin the stack
// reading it uses: the Java frames Android prints when the runtime is destroyed under a JavaScript call (a Promise
// settled by JavaScript, then host code), a tap (platform native frames only), and this test thread. Plain JUnit 4 on
// the JVM; no device.
package nitroui.brownfield

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class JavaScriptStackTest {
  private fun frame(className: String, method: String, native: Boolean = false) =
    StackTraceElement(className, method, if (native) null else "File.kt", if (native) -2 else 1)

  /** The looper frames every main-thread message runs under, down to the platform's own native frames. */
  private val looper = listOf(
    frame("android.os.Handler", "handleCallback"),
    frame("android.os.Handler", "dispatchMessage"),
    frame("android.os.Looper", "loopOnce"),
    frame("android.os.Looper", "loop"),
    frame("android.app.ActivityThread", "main"),
    frame("java.lang.reflect.Method", "invoke", native = true),
    frame("com.android.internal.os.ZygoteInit", "main"),
  )

  @Test fun host_code_reached_from_javascript_is_inside() {
    // As recorded from an app that aborted: the restart ran under `NativeRunnable.run (Native Method)`.
    val frames = listOf(
      frame("dalvik.system.VMStack", "getThreadStackTrace", native = true),
      frame("dev.example.App", "logout"),
      frame("com.margelo.nitro.core.Promise\$await\$2\$1", "invoke"),
      frame("com.margelo.nitro.utils.NativeRunnable", "run", native = true),
    ) + looper
    assertTrue(JavaScriptStack.isInside(frames.toTypedArray()))
  }

  @Test fun a_renamed_class_called_from_native_code_is_inside() {
    val frames = listOf(frame("dev.example.App", "logout"), frame("a.b", "c", native = true)) + looper
    assertTrue(JavaScriptStack.isInside(frames.toTypedArray()))
  }

  @Test fun a_tap_is_not_inside() {
    val frames = listOf(
      frame("dalvik.system.VMStack", "getThreadStackTrace", native = true),
      frame("dev.example.App", "onClick"),
      frame("android.view.View", "performClick"),
      frame("android.view.InputEventReceiver", "dispatchInputEvent"),
      frame("android.os.MessageQueue", "nativePollOnce", native = true),
      frame("android.os.MessageQueue", "next"),
    ) + looper
    assertFalse(JavaScriptStack.isInside(frames.toTypedArray()))
  }

  @Test fun this_test_thread_is_not_inside() {
    assertFalse(JavaScriptStack.entered())
  }
}
