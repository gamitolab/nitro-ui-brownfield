import UIKit

/// Tells Nitro UI that the interface style of a window with a surface in it changed.
///
/// Nitro UI's `Appearance`, and with it `useColorScheme()`, learns of a change from a notification that only Nitro
/// UI's own window class posts. An app that shows surfaces has a window of its own, so the notification never came
/// and an open surface kept the light or dark appearance it was opened with. The hosts report their trait changes
/// here, and this posts that notification for their window.
@MainActor enum AppearanceForwarding {
  /// The name Nitro UI observes (`SplashScreenWindow.colorSchemeDidChangeNotification` in nitro-ui-renderer). Its
  /// handler reads the style from the notification's object, which has to be the window.
  static let notification = Notification.Name("NitroUIColorSchemeDidChange")

  private struct Reported {
    weak var window: UIWindow?
    var style: UIUserInterfaceStyle
  }

  private struct Observed {
    weak var window: UIWindow?
  }

  /// The windows that report their own style changes (iOS 17 and later).
  private static var observed: [Observed] = []

  /// The style last posted for each window: every host in a window reports the same change, and Nitro UI is told
  /// once.
  private static var reported: [Reported] = []

  /// A host's interface style changed. `window` is the window the host is in, if any.
  static func styleChanged(in window: UIWindow?, center: NotificationCenter = .default) {
    guard let window else { return }
    post(window.traitCollection.userInterfaceStyle, for: window, center: center)
  }

  static func post(_ style: UIUserInterfaceStyle, for window: UIWindow, center: NotificationCenter) {
    reported.removeAll { $0.window == nil }
    if let index = reported.firstIndex(where: { $0.window === window }) {
      guard reported[index].style != style else { return }
      reported[index].style = style
    } else {
      reported.append(Reported(window: window, style: style))
    }
    BrownfieldLog.log("[brownfield] appearance: the window is now %@", style == .dark ? "dark" : "light")
    center.post(name: notification, object: window)
  }
}

extension AppearanceForwarding {
  /// A host's container was created: on iOS 16 a view inside it reports the style it inherits.
  static func observe(_ container: UIView) {
    if #available(iOS 17.0, *) { return }
    container.addSubview(AppearanceObserverView())
  }

  /// A host's container is in `window`: from iOS 17 the window itself reports its style, once per window. UIKit
  /// updates a window's traits when the system switches; it updates a view inside it only when it lays that view
  /// out again, which may be never while nothing else changes.
  static func observe(windowOf container: UIView) {
    guard #available(iOS 17.0, *), let window = container.window else { return }
    observed.removeAll { $0.window == nil }
    guard !observed.contains(where: { $0.window === window }) else { return }
    observed.append(Observed(window: window))
    BrownfieldLog.log("[brownfield] appearance: observing the window of a host")
    window.registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (window: UIWindow, _: UITraitCollection) in
      styleChanged(in: window)
    }
  }
}

/// iOS 16 has no `registerForTraitChanges`: UIKit tells a view of a change through an override only, and the public
/// host classes get no extra member for it. This view sits inside the host and reports the style it inherits.
@MainActor final class AppearanceObserverView: UIView {
  init() {
    super.init(frame: .zero)
    isUserInteractionEnabled = false
    isAccessibilityElement = false
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("AppearanceObserverView is created in code")
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    guard traitCollection.userInterfaceStyle != previousTraitCollection?.userInterfaceStyle else { return }
    AppearanceForwarding.styleChanged(in: window)
  }
}
