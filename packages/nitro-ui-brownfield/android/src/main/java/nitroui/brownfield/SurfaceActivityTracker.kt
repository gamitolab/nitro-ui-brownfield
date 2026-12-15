package nitroui.brownfield

import androidx.annotation.RestrictTo

/**
 * The activity rule for one surface, without Android classes. Lives in the session, so it survives a configuration
 * change. Kotlin `internal` is public in bytecode, so it is also restricted for Java callers.
 */
@RestrictTo(RestrictTo.Scope.LIBRARY)
internal class SurfaceActivityTracker {
  var activity = SurfaceActivity(isActive = false, activatedAt = 0L)
    private set

  /** The last deactivation was Activity-wide: the next activation keeps the current order. */
  private var keepOrder = false

  /**
   * Applies the host's current facts. [activityWide]: the surface stops being active only because its whole Activity
   * pauses (app to background, another Activity on top, configuration change, split-screen entry); its order is then
   * kept for its next activation. Returns true when [activity] changed. [nextOrder] is called only when a new order is
   * needed.
   */
  fun update(isActive: Boolean, activityWide: Boolean, nextOrder: () -> Long): Boolean {
    if (isActive == activity.isActive) return false
    activity =
      if (isActive) {
        val order = if (keepOrder && activity.activatedAt != 0L) activity.activatedAt else nextOrder()
        keepOrder = false
        SurfaceActivity(true, order)
      } else {
        keepOrder = activityWide
        activity.copy(isActive = false)
      }
    return true
  }
}
