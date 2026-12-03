#if DEBUG
internal import Foundation
internal import NitroUIDev
internal import UIKit

/// What a paired development build shows over the app: a small indicator while it is connected ("React dev ·
/// connected to <host:port>"), and a notice with the cause when the dev server did not answer. It also gives
/// NitroUIDev the window scene its developer menu and error sheet present in, which Nitro UI's own scene
/// delegate does in a Nitro UI app and a brownfield host does not.
///
/// It lives in its own window above the app's (status bar level) and lets every touch outside its views through,
/// so it never changes the app's own windows, key window or responder chain.
@MainActor final class DevelopmentOverlay {
  static let shared = DevelopmentOverlay()

  private var window: OverlayWindow?
  private var content: Content?
  private var waitingForScene = false

  enum Content {
    case indicator(String)
    case notice(String)
  }

  private init() {}

  func show(_ phase: DevelopmentLoader.Phase) {
    switch phase {
    case .notPaired, .probing: content = nil
    case .connecting(let server): content = .indicator("React dev · connecting to \(Self.name(server))…")
    case .connected(let server): content = .indicator("React dev · connected to \(Self.name(server))")
    case .unreachable(let server, let cause):
      content = .notice(Self.noticeText(server: server, cause: cause))
    }
    attachAndRender()
  }

  func showInvalidPairing(_ text: String) {
    content = .notice("The stored dev server pairing is not an http URL (\(text)). Showing the app's embedded content.")
    attachAndRender()
  }

  /// The notice's text: the server, the cause, and what shows instead. Platform messages often end in a full stop
  /// ("Could not connect to the server."), which is not doubled.
  static func noticeText(server: URL, cause: String) -> String {
    var trimmed = cause.trimmingCharacters(in: .whitespacesAndNewlines)
    while trimmed.hasSuffix(".") { trimmed.removeLast() }
    return "The dev server \(name(server)) did not answer: \(trimmed). Showing the app's embedded content."
  }

  /// `host:port` of the server, as the indicator names it.
  static func name(_ server: URL) -> String {
    guard let host = server.host else { return server.absoluteString }
    return server.port.map { "\(host):\($0)" } ?? host
  }

  // MARK: Window

  private func attachAndRender() {
    if window == nil, let scene = Self.activeScene() {
      DevLauncher.bind(to: scene)
      let window = OverlayWindow(windowScene: scene)
      window.windowLevel = .statusBar
      window.backgroundColor = .clear
      window.rootViewController = OverlayViewController()
      window.isHidden = false
      self.window = window
    }
    if window == nil {
      waitForScene()
      return
    }
    (window?.rootViewController as? OverlayViewController)?.render(content)
  }

  /// `configure` usually runs in `application(_:didFinishLaunchingWithOptions:)`, before any scene exists.
  private func waitForScene() {
    guard !waitingForScene else { return }
    waitingForScene = true
    NotificationCenter.default.addObserver(
      forName: UIScene.didActivateNotification, object: nil, queue: .main
    ) { _ in
      MainActor.assumeIsolated { DevelopmentOverlay.shared.attachAndRender() }
    }
  }

  private static func activeScene() -> UIWindowScene? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    return scenes.first { $0.activationState == .foregroundActive }
      ?? scenes.first { $0.activationState == .foregroundInactive }
  }

  /// The developer menu of NitroUIDev, toggled from the indicator. The menu's own entry points are a key command
  /// and the dev server's `m`; NitroUIDev exposes the toggle as an Objective-C action on `UIViewController`.
  fileprivate static func toggleDeveloperMenu(from window: UIWindow?) {
    let selector = NSSelectorFromString("nitroUIDevMenu")
    let appWindow = window?.windowScene?.windows.first { $0.windowLevel == .normal && !$0.isHidden }
    guard let root = appWindow?.rootViewController, root.responds(to: selector) else { return }
    root.perform(selector)
  }

  fileprivate func dismiss() {
    content = nil
    attachAndRender()
  }
}

/// Lets touches through everywhere except on its visible subviews.
private final class OverlayWindow: UIWindow {
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let view = super.hitTest(point, with: event)
    return view === self || view === rootViewController?.view ? nil : view
  }
}

private final class OverlayViewController: UIViewController {
  private let indicator = UIButton(type: .system)
  private let notice = UIStackView()
  private let noticeLabel = UILabel()

  override func loadView() {
    view = UIView()
    view.backgroundColor = .clear

    var configuration = UIButton.Configuration.filled()
    configuration.baseBackgroundColor = UIColor.systemGreen.withAlphaComponent(0.92)
    configuration.baseForegroundColor = .white
    configuration.cornerStyle = .capsule
    configuration.contentInsets = NSDirectionalEdgeInsets(top: 4, leading: 10, bottom: 4, trailing: 10)
    indicator.configuration = configuration
    indicator.titleLabel?.font = .systemFont(ofSize: 11, weight: .semibold)
    indicator.accessibilityIdentifier = "nuib.dev.indicator"
    indicator.addAction(UIAction { [weak self] _ in DevelopmentOverlay.toggleDeveloperMenu(from: self?.view.window) }, for: .touchUpInside)

    noticeLabel.numberOfLines = 0
    noticeLabel.font = .systemFont(ofSize: 13)
    noticeLabel.textColor = .white
    noticeLabel.accessibilityIdentifier = "nuib.dev.notice"
    let retry = UIButton(type: .system)
    retry.setTitle("Retry", for: .normal)
    retry.setTitleColor(.white, for: .normal)
    retry.titleLabel?.font = .boldSystemFont(ofSize: 13)
    retry.accessibilityIdentifier = "nuib.dev.retry"
    retry.addAction(UIAction { _ in DevelopmentLoader.shared.retry() }, for: .touchUpInside)
    let close = UIButton(type: .system)
    close.setTitle("Dismiss", for: .normal)
    close.setTitleColor(.white, for: .normal)
    close.titleLabel?.font = .systemFont(ofSize: 13)
    close.accessibilityIdentifier = "nuib.dev.dismiss"
    close.addAction(UIAction { _ in DevelopmentOverlay.shared.dismiss() }, for: .touchUpInside)
    let buttons = UIStackView(arrangedSubviews: [UIView(), close, retry])
    buttons.spacing = 16
    notice.axis = .vertical
    notice.spacing = 8
    notice.addArrangedSubview(noticeLabel)
    notice.addArrangedSubview(buttons)
    notice.isLayoutMarginsRelativeArrangement = true
    notice.layoutMargins = UIEdgeInsets(top: 12, left: 14, bottom: 10, right: 14)
    notice.backgroundColor = UIColor.systemOrange.withAlphaComponent(0.95)
    notice.layer.cornerRadius = 12
    notice.accessibilityIdentifier = "nuib.dev.noticeBox"

    for subview in [indicator, notice] as [UIView] {
      subview.translatesAutoresizingMaskIntoConstraints = false
      subview.isHidden = true
      view.addSubview(subview)
    }
    let guide = view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      indicator.leadingAnchor.constraint(equalTo: guide.leadingAnchor, constant: 12),
      indicator.bottomAnchor.constraint(equalTo: guide.bottomAnchor, constant: -8),
      notice.leadingAnchor.constraint(equalTo: guide.leadingAnchor, constant: 12),
      notice.trailingAnchor.constraint(equalTo: guide.trailingAnchor, constant: -12),
      notice.bottomAnchor.constraint(equalTo: guide.bottomAnchor, constant: -8),
    ])
  }

  func render(_ content: DevelopmentOverlay.Content?) {
    loadViewIfNeeded()
    indicator.isHidden = true
    notice.isHidden = true
    switch content {
    case .indicator(let text):
      indicator.setTitle(text, for: .normal)
      indicator.accessibilityLabel = text
      indicator.isHidden = false
    case .notice(let text):
      noticeLabel.text = text
      noticeLabel.accessibilityLabel = text
      notice.isHidden = false
    case nil:
      break
    }
  }
}
#endif
