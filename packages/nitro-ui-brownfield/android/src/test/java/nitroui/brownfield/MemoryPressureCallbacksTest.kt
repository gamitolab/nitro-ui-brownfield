package nitroui.brownfield

import android.content.ComponentCallbacks2
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The callbacks `BrownfieldRuntime` registers on the application ask for a JavaScript collection under memory
 * pressure (issue #18). JVM test, no device; command in src/test/README.md.
 */
class MemoryPressureCallbacksTest {
  private var collections = 0
  private val callbacks = MemoryPressureCallbacks { collections++ }

  @Test fun trimMemoryBelowRunningLowDoesNotCollect() {
    callbacks.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_RUNNING_MODERATE)
    assertEquals(0, collections)
  }

  @Test fun trimMemoryFromRunningLowUpCollectsOncePerCallback() {
    callbacks.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW)
    assertEquals(1, collections)
    callbacks.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL)
    assertEquals(2, collections)
  }

  /** The only two levels Android 14 and later deliver. */
  @Test fun uiHiddenAndBackgroundCollect() {
    callbacks.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN)
    callbacks.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_BACKGROUND)
    assertEquals(2, collections)
  }

  @Test fun lowMemoryCollects() {
    @Suppress("DEPRECATION")
    callbacks.onLowMemory()
    assertEquals(1, collections)
  }
}
