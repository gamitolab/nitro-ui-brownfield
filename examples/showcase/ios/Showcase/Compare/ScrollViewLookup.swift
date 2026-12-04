import UIKit

/// The scroll view inside the `TrailList` surface. Neither the library nor Nitro UI has an API to drive
/// or observe the scroll position of a list inside a surface, so the app walks the views under the
/// surface's host with public UIKit API only (`subviews`) and takes the first `UIScrollView` subclass, preferring a
/// `UICollectionView` (what Nitro UI's `List` is documented to use on iOS). It is not public API of either project:
/// the screens say so whenever the link relies on it.
///
/// The lookup runs again after every remount and every `updateProps`, and "not found" is a normal outcome: the
/// screens then show `link-unavailable` and the solo runs fall back to scrolling by hand. The found view is held
/// weakly and only its `contentOffset` is read and written: its delegate and gestures stay Nitro UI's.
@MainActor
final class ScrollViewLookup {
  enum Outcome: Equatable {
    /// No live host to search, or a search still retrying.
    case waiting
    case found
    case notFound
  }

  /// A surface reports `live` when React rendered for the first time; the list may land in the view tree a frame or
  /// two later, so the search retries for a short, bounded time before it reports "not found".
  static let maxAttempts = 20
  static let retryInterval: Duration = .milliseconds(50)

  private(set) var outcome = Outcome.waiting
  /// The attempts the last search took (1 when the list was there at `live`).
  private(set) var attempts = 0
  private weak var found: UIScrollView?
  private weak var host: UIView?
  private var search: Task<Void, Never>?
  /// Called when the outcome or the found view changes.
  var onChange: (() -> Void)?

  /// The found scroll view while it is still inside the host it was found in; nil otherwise.
  var scrollView: UIScrollView? {
    guard let found, let host, found.isDescendant(of: host) else { return nil }
    return found
  }

  /// The class of the found view, for the device pass ("UICollectionView" or a subclass name).
  var foundClassName: String? { scrollView.map { String(describing: type(of: $0)) } }

  /// Starts a new search under `host` (after a mount, a retry or a props update).
  func start(in host: UIView) {
    search?.cancel()
    self.host = host
    found = nil
    attempts = 0
    set(.waiting)
    search = Task { @MainActor [weak self] in
      for attempt in 1...Self.maxAttempts {
        guard let self, !Task.isCancelled else { return }
        self.attempts = attempt
        if let view = self.host.flatMap(Self.find(in:)) {
          self.found = view
          self.set(.found, force: true)
          return
        }
        try? await Task.sleep(for: Self.retryInterval)
      }
      guard let self, !Task.isCancelled else { return }
      self.set(.notFound)
    }
  }

  /// Checks that the found view is still the list under the host; searches again when it is gone (React may replace
  /// the list on a props update).
  func revalidate() {
    guard outcome == .found, let host, scrollView == nil else { return }
    start(in: host)
  }

  /// Forgets the host (the surface is mounting, failed or closed).
  func reset() {
    search?.cancel()
    search = nil
    host = nil
    found = nil
    attempts = 0
    set(.waiting)
  }

  private func set(_ outcome: Outcome, force: Bool = false) {
    guard force || outcome != self.outcome else { return }
    self.outcome = outcome
    onChange?()
  }

  /// Breadth first under `root`: the first `UICollectionView`, else the first `UIScrollView`. Public UIKit API only.
  static func find(in root: UIView) -> UIScrollView? {
    var queue = root.subviews
    var index = 0
    var firstScrollView: UIScrollView?
    while index < queue.count {
      let view = queue[index]
      index += 1
      if let list = view as? UICollectionView { return list }
      if firstScrollView == nil, let scroll = view as? UIScrollView { firstScrollView = scroll }
      queue.append(contentsOf: view.subviews)
    }
    return firstScrollView
  }
}

extension UIScrollView {
  /// The content offset measured from the top of the content (the adjusted top inset removed), so two lists with
  /// different insets compare row for row.
  var contentPosition: CGFloat { contentOffset.y + adjustedContentInset.top }

  /// The range `contentPosition` can take without overscroll: 0 up to content height minus the visible height.
  var contentRange: CGFloat {
    max(0, contentSize.height + adjustedContentInset.top + adjustedContentInset.bottom - bounds.height)
  }

  /// Sets the content position, clamped to `contentRange`.
  func setContentPosition(_ position: CGFloat) {
    let clamped = min(max(position, 0), contentRange)
    contentOffset = CGPoint(x: contentOffset.x, y: clamped - adjustedContentInset.top)
  }
}
