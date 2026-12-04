package nitroui.brownfield

import android.content.ComponentCallbacks2
import android.content.res.Configuration

/**
 * Turns the system's memory pressure callbacks into a request to collect: `onLowMemory`, and `onTrimMemory` from
 * `TRIM_MEMORY_RUNNING_LOW` up. `TRIM_MEMORY_UI_HIDDEN` is above that level, so a collection also runs each time the
 * app's UI goes out of sight. From Android 14 that and `TRIM_MEMORY_BACKGROUND` are the only levels delivered.
 * The system calls these on the main thread.
 */
internal class MemoryPressureCallbacks(private val collect: () -> Unit) : ComponentCallbacks2 {
  override fun onTrimMemory(level: Int) {
    if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) collect()
  }

  @Deprecated("Deprecated in Java")
  override fun onLowMemory() = collect()

  override fun onConfigurationChanged(newConfig: Configuration) {}
}
