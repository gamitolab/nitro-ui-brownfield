import HostUI
import UIKit

/// A full-screen React surface, pushed on the app's own navigation stack like any other screen. `Profile` and its
/// `viewController(userName:)` are generated from the surface's props type in examples/surfaces.
enum ProfileScreen {
  static func make() -> UIViewController {
    let screen = Profile.viewController(userName: "Ada")
    screen.title = "Profile"
    screen.delegate = SurfaceLogger.shared
    screen.view.accessibilityIdentifier = "profile.surface"
    return screen
  }
}

/// A native screen with a native stepper that changes the props of an embedded React block.
final class EmbeddedBlockViewController: UIViewController, SurfaceHostDelegate {
  private let stepper = UIStepper()
  private let valueLabel = UILabel()
  private let stateLabel = UILabel()
  private let retryButton = UIButton(configuration: .bordered())
  private var block: SurfaceHostView?

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Embedded block"
    view.backgroundColor = .systemBackground

    let header = UILabel()
    header.text = "Native screen with a React block"
    header.font = .preferredFont(forTextStyle: .headline)

    stepper.minimumValue = 0
    stepper.maximumValue = 99
    stepper.accessibilityIdentifier = "embedded.stepper"
    stepper.addAction(UIAction { [weak self] _ in self?.stepperChanged() }, for: .valueChanged)
    valueLabel.accessibilityIdentifier = "embedded.value"
    valueLabel.text = "Native value: 0"
    stateLabel.accessibilityIdentifier = "embedded.state"
    stateLabel.font = .preferredFont(forTextStyle: .footnote)
    // Shown while the block is failed: mounts the same surface again in the same host.
    retryButton.setTitle("Retry the block", for: .normal)
    retryButton.accessibilityIdentifier = "embedded.retry"
    retryButton.isHidden = true
    retryButton.addAction(UIAction { [weak self] _ in self?.block?.retry() }, for: .touchUpInside)

    let controls = UIStackView(arrangedSubviews: [valueLabel, stepper])
    controls.spacing = 16

    // `Counter.view(count:)` is generated from the surface's props type in examples/surfaces.
    let block = Counter.view(count: 0)
    block.delegate = self
    block.accessibilityIdentifier = "embedded.block"
    block.heightAnchor.constraint(equalToConstant: 140).isActive = true
    self.block = block

    let footer = UILabel()
    footer.text = "Everything outside the green block is UIKit."
    footer.font = .preferredFont(forTextStyle: .footnote)
    footer.numberOfLines = 0

    let stack = UIStackView(arrangedSubviews: [header, controls, block, stateLabel, retryButton, footer])
    stack.axis = .vertical
    stack.spacing = 16
    stack.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 24),
      stack.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
    ])
  }

  private func stepperChanged() {
    let count = Int(stepper.value)
    valueLabel.text = "Native value: \(count)"
    do {
      try block?.updateProps(Counter.props(count: Double(count)))
    } catch {
      NSLog("[host] updateProps failed: %@", String(describing: error))
    }
  }

  func surfaceHost(_ host: any SurfaceHost, didChange state: SurfaceState) {
    SurfaceLogger.shared.surfaceHost(host, didChange: state)
    stateLabel.text = "Block state: \(describe(state))"
    if case .failed = state { retryButton.isHidden = false } else { retryButton.isHidden = true }
  }

  func surfaceHost(_ host: any SurfaceHost, didReport timings: SurfaceTimings) {
    SurfaceLogger.shared.surfaceHost(host, didReport: timings)
  }
}
