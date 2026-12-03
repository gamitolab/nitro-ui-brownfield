package nitroui.brownfield

import android.content.Context
import android.content.pm.ApplicationInfo
import android.util.Log

/**
 * The library's one logger. Silent in release builds of the app unless enabled with
 * `adb shell setprop log.tag.brownfield DEBUG`; on in debuggable builds.
 */
internal object BrownfieldLog {
  const val TAG = "brownfield"

  @Volatile private var debuggable = false

  /** Learns from the first context the library sees whether the app is a debuggable build. */
  fun noteContext(context: Context) {
    if (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) debuggable = true
  }

  val enabled: Boolean
    get() = debuggable || Log.isLoggable(TAG, Log.DEBUG)

  fun i(message: String) {
    if (enabled) Log.i(TAG, message)
  }

  fun w(message: String) {
    if (enabled) Log.w(TAG, message)
  }
}
