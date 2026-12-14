package nitroui.brownfield

import androidx.annotation.RestrictTo
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callAndForget
import com.margelo.nitro.core.callSync

/**
 * The JavaScript observers the app bundle installs (`SurfaceRegistry.installObservers`). Main thread.
 *
 * [BrownfieldRuntime] calls [clear] when it creates a runtime and [runtimeWillDestroy] before it drops the handlers.
 * [sendSurfaceActivity] is the entry for whoever tracks a mounted surface's activity.
 */
@RestrictTo(RestrictTo.Scope.LIBRARY)
internal object JavaScriptObservers {
  private var activityChanged: Callback<(surfaceId: String, isActive: Boolean) -> Unit>? = null
  private var willDestroy: Callback<() -> Unit>? = null

  fun install(
    activityChanged: Callback<(surfaceId: String, isActive: Boolean) -> Unit>,
    runtimeWillDestroy: Callback<() -> Unit>,
  ) {
    this.activityChanged = activityChanged
    this.willDestroy = runtimeWillDestroy
  }

  /** Tells JavaScript a mounted surface's activity. Delivered in call order; never throws. */
  fun sendSurfaceActivity(surfaceId: String, isActive: Boolean) {
    activityChanged?.callAndForget(surfaceId, isActive)
  }

  /** Synchronously, while JavaScript is alive; then forgets both. */
  fun runtimeWillDestroy() {
    val callback = willDestroy
    clear()
    try {
      callback?.callSync()
    } catch (error: Throwable) {
      BrownfieldLog.w("[brownfield] runtimeWillDestroy threw: $error")
    }
  }

  fun clear() {
    activityChanged = null
    willDestroy = null
  }
}
