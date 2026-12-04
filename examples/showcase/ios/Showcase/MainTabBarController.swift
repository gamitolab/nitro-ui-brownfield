import UIKit

/// The five destinations of the bottom bar, each on its own navigation stack.
final class MainTabBarController: UITabBarController, UITabBarControllerDelegate {
  override func viewDidLoad() {
    super.viewDidLoad()
    delegate = self
    let appearance = UITabBarAppearance()
    appearance.configureWithOpaqueBackground()
    appearance.backgroundColor = Palette.paper
    appearance.shadowColor = Palette.hairline
    for layout in [appearance.stackedLayoutAppearance, appearance.inlineLayoutAppearance, appearance.compactInlineLayoutAppearance] {
      layout.normal.iconColor = Palette.muted
      layout.normal.titleTextAttributes = [.foregroundColor: Palette.muted]
      layout.selected.iconColor = Palette.host
      layout.selected.titleTextAttributes = [.foregroundColor: Palette.host]
    }
    tabBar.standardAppearance = appearance
    tabBar.scrollEdgeAppearance = appearance

    viewControllers = Destination.allCases.map { destination in
      let navigation = OrientationNavigationController(rootViewController: destination.makeRoot())
      navigation.navigationBar.prefersLargeTitles = true
      Self.style(navigation.navigationBar)
      navigation.tabBarItem = UITabBarItem(
        title: destination.title, image: UIImage(systemName: destination.symbol), tag: destination.rawValue)
      navigation.tabBarItem.accessibilityIdentifier = "tab.\(destination.identifier)"
      return navigation
    }
  }

  /// The selected tab's stack decides (see `OrientationNavigationController`).
  override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
    selectedViewController?.supportedInterfaceOrientations ?? .portrait
  }

  // Not `tabBar(_:didSelect:)`: UITabBarController does not implement it, so calling super aborts.
  func tabBarController(_ tabBarController: UITabBarController, didSelect viewController: UIViewController) {
    setNeedsUpdateOfSupportedInterfaceOrientations()
  }

  private static func style(_ bar: UINavigationBar) {
    let appearance = UINavigationBarAppearance()
    appearance.configureWithOpaqueBackground()
    appearance.backgroundColor = Palette.page
    appearance.shadowColor = Palette.hairline
    appearance.titleTextAttributes = [.foregroundColor: Palette.ink, .font: Typography.heading]
    appearance.largeTitleTextAttributes = [.foregroundColor: Palette.ink, .font: Typography.titleLarge]
    let largeTitle = appearance.copy()
    largeTitle.shadowColor = .clear
    bar.standardAppearance = appearance
    bar.compactAppearance = appearance
    bar.scrollEdgeAppearance = largeTitle
  }
}

enum Destination: Int, CaseIterable {
  case home, compare, charts, surfaces, interplay

  var title: String {
    switch self {
    case .home: "Home"
    case .compare: "Compare"
    case .charts: "Charts"
    case .surfaces: "Surfaces"
    case .interplay: "Interplay"
    }
  }

  var identifier: String { String(describing: self) }

  var symbol: String {
    switch self {
    case .home: "house"
    case .compare: "rectangle.split.2x1"
    case .charts: "chart.xyaxis.line"
    case .surfaces: "square.3.layers.3d"
    case .interplay: "powerplug"
    }
  }

  @MainActor func makeRoot() -> UIViewController {
    switch self {
    case .home:
      HomeViewController()
    case .compare:
      CompareViewController()
    case .charts:
      ChartsViewController()
    case .surfaces:
      SurfacesViewController()
    case .interplay:
      InterplayViewController()
    }
  }
}

/// Landscape on a phone only where a landscape layout is drawn: the Compare root, the Charts root and the charts video
/// layout. Every other screen is portrait only, so a solo run is never rotated mid-recording. A tablet keeps every
/// orientation.
final class OrientationNavigationController: UINavigationController {
  override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
    guard traitCollection.userInterfaceIdiom == .phone else { return .all }
    return Self.allowsLandscape(topViewController, isRoot: viewControllers.count == 1) ? .allButUpsideDown : .portrait
  }

  static func allowsLandscape(_ controller: UIViewController?, isRoot: Bool) -> Bool {
    switch controller {
    case is CompareViewController, is ChartsViewController: isRoot
    case is ChartsBoardViewController: true
    default: false
    }
  }

  override func pushViewController(_ viewController: UIViewController, animated: Bool) {
    super.pushViewController(viewController, animated: animated)
    orientationsChanged()
  }

  override func popViewController(animated: Bool) -> UIViewController? {
    defer { orientationsChanged() }
    return super.popViewController(animated: animated)
  }

  override func popToRootViewController(animated: Bool) -> [UIViewController]? {
    defer { orientationsChanged() }
    return super.popToRootViewController(animated: animated)
  }

  override func setViewControllers(_ viewControllers: [UIViewController], animated: Bool) {
    super.setViewControllers(viewControllers, animated: animated)
    orientationsChanged()
  }

  private func orientationsChanged() {
    (tabBarController ?? self).setNeedsUpdateOfSupportedInterfaceOrientations()
  }
}
