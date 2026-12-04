import UIKit

/// Linked scroll between the native list and the Nitro UI list (the linked state).
///
/// The list the user drags or flings is the source. Each list's `contentOffset` is observed with KVO, which reports
/// the change inside the main-thread call that makes it; in that same call the other list is set to the same content
/// position (both rows are 72 pt, so the same row index and fraction), clamped to its own range (Items 0, different
/// content heights). The follower's own change is never fed back (a guard while writing), and a list that is not
/// being dragged or flung never becomes the source. Unlinking stops mirroring; linking again snaps the follower to the
/// last source (the native list until the user drags the other one).
@MainActor
final class ScrollLink {
  /// The line every screen that relies on the lookup shows (Compare under the link state, the solo runs).
  static let unsupportedLookupLine = "Linked through an unsupported lookup of the list's scroll view."

  private weak var native: UIScrollView?
  private weak var react: UIScrollView?
  private weak var source: UIScrollView?
  private var observations: [NSKeyValueObservation] = []
  private var writing = false

  var isLinked = true {
    didSet { if isLinked, !oldValue { snap() } }
  }

  /// Both lists are attached.
  var isConnected: Bool { native != nil && react != nil }

  /// Observes both lists; the native list is the source until the user drags the Nitro UI one. Linked, the follower
  /// snaps to the source at once.
  func connect(native: UIScrollView, react: UIScrollView) {
    if native === self.native, react === self.react { return }
    disconnect()
    self.native = native
    self.react = react
    source = native
    observations = [native, react].map { list in
      list.observe(\.contentOffset, options: []) { [weak self] list, _ in
        MainActor.assumeIsolated { self?.offsetChanged(list) }
      }
    }
    snap()
  }

  func disconnect() {
    observations.forEach { $0.invalidate() }
    observations = []
    native = nil
    react = nil
  }

  /// Sets the follower to the source's position (relink, or a props update that moved one list).
  func snap() {
    guard isLinked, let source, let follower = other(than: source) else { return }
    write(follower, source.contentPosition)
  }

  /// Makes the native list the source again and snaps the other list to it (after a settings change).
  func restart() {
    source = native
    snap()
  }

  private func other(than list: UIScrollView) -> UIScrollView? {
    list === native ? react : (list === react ? native : nil)
  }

  private func offsetChanged(_ list: UIScrollView) {
    guard !writing, let follower = other(than: list) else { return }
    // Only a list moved by the user leads; a finger on the other list wins over this one's deceleration.
    guard list.isTracking || list.isDragging || list.isDecelerating else { return }
    // Unlinked, the list the user moves is still remembered, so linking again snaps the other one to it.
    guard isLinked else {
      if list.isTracking { source = list }
      return
    }
    if follower.isTracking, !list.isTracking { return }
    if source !== list {
      source = list
      // Stops the old source's deceleration, so it does not take the lead back on its next frame.
      writing = true
      follower.setContentOffset(follower.contentOffset, animated: false)
      writing = false
    }
    write(follower, list.contentPosition)
  }

  private func write(_ follower: UIScrollView, _ position: CGFloat) {
    writing = true
    follower.setContentPosition(position)
    writing = false
  }
}
