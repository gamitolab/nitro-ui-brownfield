/// The activity rule for one surface, without UIKit: active or not, and the order of its last activation.
struct SurfaceActivityTracker {
  private(set) var activity = SurfaceActivity(isActive: false, activatedAt: 0)

  /// The last deactivation came from a full-screen presentation over the surface: the next activation keeps the
  /// current order.
  private var keepOrder = false

  /// Returns true when `activity` changed. `nextOrder` is called only when a new order is needed.
  ///
  /// `coveredByPresentation`: the surface stops being active only because a view controller is presented over it
  /// full screen (the iOS counterpart of another Activity on top on Android). Its order is then kept for its next
  /// activation, so two surfaces under the cover keep their order after it is dismissed, whatever order UIKit reports
  /// them in. App background reaches no `viewWillDisappear`, so it changes nothing here.
  mutating func setActive(_ isActive: Bool, coveredByPresentation: Bool = false, nextOrder: () -> UInt64) -> Bool {
    guard isActive != activity.isActive else { return false }
    if isActive {
      let order = keepOrder && activity.activatedAt != 0 ? activity.activatedAt : nextOrder()
      keepOrder = false
      activity = SurfaceActivity(isActive: true, activatedAt: order)
    } else {
      keepOrder = coveredByPresentation
      activity = SurfaceActivity(isActive: false, activatedAt: activity.activatedAt)
    }
    return true
  }
}
