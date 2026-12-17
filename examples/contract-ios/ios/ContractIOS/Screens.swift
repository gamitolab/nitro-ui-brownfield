import NitroBrownfield
import NitroBrownfieldContract
import UIKit

/// The React screens of src/index.tsx, opened through the base's API. Only these lines name the base's types.
enum Screens {
  static func orders(_ label: String) -> SurfaceViewController {
    make(SurfaceViewController(descriptor: descriptor("OrdersScreen", ["label": .string(label)])), "Orders \(label)")
  }

  static func shop(run: Bool) -> SurfaceViewController {
    make(SurfaceViewController(descriptor: descriptor("ShopScreen", ["run": .bool(run)])), "Shop")
  }

  static func plain() -> SurfaceViewController {
    make(SurfaceViewController(descriptor: descriptor("PlainScreen", [:])), "Plain")
  }

  static func editor() -> EditorScreenController {
    make(EditorScreenController(descriptor: descriptor("EditorScreen", [:])), "Editor")
  }

  /// An embedded React block, for a native screen that shows two of them at once.
  static func ordersBlock(_ label: String) -> SurfaceHostView {
    let block = SurfaceHostView(descriptor: descriptor("OrdersScreen", ["label": .string(label)]))
    block.accessibilityIdentifier = "block.\(label)"
    return block
  }

  private static func descriptor(_ name: String, _ props: [String: SurfaceValue]) -> SurfaceDescriptor {
    // The names and props are fixed and valid; a failure here is a programming error of the example.
    try! SurfaceDescriptor(name: name, props: props)
  }

  private static func make<Screen: UIViewController>(_ screen: Screen, _ title: String) -> Screen {
    screen.title = title
    screen.edgesForExtendedLayout = []
    return screen
  }
}

/// The editor: its back button asks React first (`BackHandler`), and closes the screen only when nobody answers.
final class EditorScreenController: SurfaceViewController {
  /// Set by the back button; read by the back-sync scenario.
  private(set) var lastBack = "none"

  override func viewDidLoad() {
    super.viewDidLoad()
    navigationItem.hidesBackButton = true
    navigationItem.leftBarButtonItem = UIBarButtonItem(
      title: "Back", primaryAction: UIAction { [weak self] _ in self?.pressBack() })
  }

  /// The back button. Answered synchronously by React while the draft is unsaved; otherwise the host closes.
  @discardableResult
  func pressBack() -> String {
    do {
      if try Contracts.consume(BackHandler.self).handleBack() {
        lastBack = "handled by React"
        return lastBack
      }
      lastBack = "React declined"
    } catch let error as ContractError where reasonName(error) == "noProvider" {
      lastBack = "nobody answers"
    } catch {
      lastBack = "failed: \(describe(error))"
    }
    navigationController?.popViewController(animated: false)
    return lastBack
  }
}

/// A plain native screen pushed over a React screen, so that screen is covered.
final class CoverViewController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Native cover"
    view.backgroundColor = .systemYellow.withAlphaComponent(0.3)
    let label = UILabel()
    label.text = "A native screen covers the React screen below"
    label.numberOfLines = 0
    label.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(label)
    NSLayoutConstraint.activate([
      label.centerYAnchor.constraint(equalTo: view.centerYAnchor),
      label.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
      label.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
    ])
  }
}

/// A native screen with two embedded React blocks; the second is added later, so it becomes active last.
final class TwoBlocksViewController: UIViewController {
  let top = Screens.ordersBlock("top")
  let bottom = Screens.ordersBlock("bottom")
  private let stack = UIStackView()

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Two blocks"
    view.backgroundColor = .systemBackground
    stack.axis = .vertical
    stack.spacing = 12
    stack.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
      stack.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
      top.heightAnchor.constraint(equalToConstant: 220),
      bottom.heightAnchor.constraint(equalToConstant: 220),
    ])
    stack.addArrangedSubview(top)
  }

  func addBottom() { stack.addArrangedSubview(bottom) }

  func removeBottom() {
    bottom.close()
    bottom.removeFromSuperview()
  }
}

/// Two blocks side by side, each in its own child view controller; UIKit reports the children's appearance in a fixed
/// order. Block B is shown at once; block A is added later, so before a full-screen cover A is the later one. The
/// scenario `latest-cover` runs both arrangements (A on the left, A on the right): without the kept order, whichever
/// arrangement UIKit reports A first in would hand the answer to B after the cover is dismissed.
final class SideBySideViewController: UIViewController {
  private let left = UIViewController()
  private let right = UIViewController()
  private let lateOnLeft: Bool
  let blockA = Screens.ordersBlock("A")
  let blockB = Screens.ordersBlock("B")

  init(lateOnLeft: Bool) {
    self.lateOnLeft = lateOnLeft
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("created in code")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Side by side"
    view.backgroundColor = .systemBackground
    let row = UIStackView()
    row.axis = .horizontal
    row.spacing = 12
    row.distribution = .fillEqually
    row.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(row)
    NSLayoutConstraint.activate([
      row.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
      row.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
      row.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
      row.heightAnchor.constraint(equalToConstant: 320),
    ])
    for child in [left, right] {
      addChild(child)
      row.addArrangedSubview(child.view)
      child.didMove(toParent: self)
    }
    place(blockB, in: lateOnLeft ? right : left)
  }

  func addBlockA() { place(blockA, in: lateOnLeft ? left : right) }

  private func place(_ block: UIView, in child: UIViewController) {
    block.translatesAutoresizingMaskIntoConstraints = false
    child.view.addSubview(block)
    NSLayoutConstraint.activate([
      block.topAnchor.constraint(equalTo: child.view.topAnchor),
      block.bottomAnchor.constraint(equalTo: child.view.bottomAnchor),
      block.leadingAnchor.constraint(equalTo: child.view.leadingAnchor),
      block.trailingAnchor.constraint(equalTo: child.view.trailingAnchor),
    ])
  }
}
