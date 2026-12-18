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
  private let answerLabel = UILabel()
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

    // The contracts: the app sets a value the block shows, and calls a member the block provides.
    let addMessage = UIButton(configuration: .bordered())
    addMessage.setTitle("Add a message", for: .normal)
    addMessage.accessibilityIdentifier = "embedded.addMessage"
    addMessage.addAction(UIAction { _ in
      let messages = AppServicesHost.shared.messages
      messages.set(messages.value + 1)
    }, for: .touchUpInside)
    let ask = UIButton(configuration: .bordered())
    ask.setTitle("Ask the block", for: .normal)
    ask.accessibilityIdentifier = "embedded.ask"
    ask.addAction(UIAction { [weak self] _ in self?.askTheBlock() }, for: .touchUpInside)
    let contractControls = UIStackView(arrangedSubviews: [addMessage, ask])
    contractControls.spacing = 16
    answerLabel.accessibilityIdentifier = "embedded.answer"
    answerLabel.text = "Block says: nothing yet"
    answerLabel.font = .preferredFont(forTextStyle: .footnote)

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

    let stack = UIStackView(arrangedSubviews: [header, controls, block, stateLabel, retryButton, contractControls, answerLabel, footer])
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

  /// A sync call to the contract `CounterReport`, which the block provides while it is on screen.
  private func askTheBlock() {
    do {
      answerLabel.text = "Block says: \(try Contracts.consume(CounterReport.self).describe())"
    } catch let error as ContractError {
      answerLabel.text = "Block says nothing: \(error.message)"
    } catch {
      answerLabel.text = "Block says nothing: \(error)"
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

/// A native screen for the two things a host does to an embedded block besides changing its props: it shows the
/// keyboard over it, and it changes the block's frame or takes the block out of its view tree and puts it back.
/// The block is the `Note` surface, which has a text field and shows the keyboard inset it reads.
final class EmbeddedNoteViewController: UIViewController, SurfaceHostDelegate {
  /// The tall height reaches the part of the screen the keyboard covers: a block reads as its keyboard inset the
  /// part of itself that the keyboard covers.
  private static let heights: [CGFloat] = [180, 440]
  private let stateLabel = UILabel()
  private let slotLabel = UILabel()
  private let styleLabel = UILabel()
  private let stack = UIStackView()
  private var block: SurfaceHostView?
  private var height: NSLayoutConstraint?
  private var top: NSLayoutConstraint?
  private var bottom: NSLayoutConstraint?

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Keyboard and resize"
    view.backgroundColor = .systemBackground

    // `Note.view(title:)` is generated from the surface's props type in examples/surfaces.
    let block = Note.view(title: "Note block")
    block.delegate = self
    block.accessibilityIdentifier = "note.block"
    let height = block.heightAnchor.constraint(equalToConstant: Self.heights[0])
    height.isActive = true
    self.block = block
    self.height = height

    stateLabel.accessibilityIdentifier = "note.state"
    stateLabel.font = .preferredFont(forTextStyle: .footnote)
    // A native view the host places under the block: the keyboard must not move it.
    slotLabel.accessibilityIdentifier = "note.slot"
    slotLabel.text = "Native view under the block"
    slotLabel.font = .preferredFont(forTextStyle: .footnote)

    let resize = UIButton(configuration: .bordered())
    resize.setTitle("Resize the block", for: .normal)
    resize.accessibilityIdentifier = "note.resize"
    resize.addAction(UIAction { [weak self] _ in self?.resize() }, for: .touchUpInside)
    let reattach = UIButton(configuration: .bordered())
    reattach.setTitle("Take out and put back", for: .normal)
    reattach.accessibilityIdentifier = "note.reattach"
    reattach.addAction(UIAction { [weak self] _ in self?.reattach() }, for: .touchUpInside)
    let move = UIButton(configuration: .bordered())
    move.setTitle("Move", for: .normal)
    move.accessibilityIdentifier = "note.move"
    move.addAction(UIAction { [weak self] _ in self?.move() }, for: .touchUpInside)
    let style = UIButton(configuration: .bordered())
    style.setTitle("Style", for: .normal)
    style.accessibilityIdentifier = "note.switchStyle"
    style.addAction(UIAction { [weak self] _ in self?.switchStyle() }, for: .touchUpInside)
    let controls = UIStackView(arrangedSubviews: [resize, reattach, move, style])
    controls.spacing = 12

    // What the native side reads for light or dark, next to what the block reads.
    styleLabel.accessibilityIdentifier = "note.style"
    styleLabel.font = .preferredFont(forTextStyle: .footnote)
    showStyle()
    for view in [block, slotLabel, stateLabel, styleLabel, controls] as [UIView] { stack.addArrangedSubview(view) }
    stack.axis = .vertical
    stack.spacing = 12
    stack.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(stack)
    let top = stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 16)
    self.top = top
    bottom = stack.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -16)
    NSLayoutConstraint.activate([
      top,
      stack.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
    ])
  }

  private func showStyle() {
    let style = view.window?.traitCollection.userInterfaceStyle ?? traitCollection.userInterfaceStyle
    styleLabel.text = "Native style: \(style == .dark ? "dark" : "light")"
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    showStyle()
  }

  /// Switches the app's window between dark and light, as an app with its own theme setting does.
  private func switchStyle() {
    guard let window = view.window else { return }
    window.overrideUserInterfaceStyle = window.traitCollection.userInterfaceStyle == .dark ? .light : .dark
    showStyle()
  }

  private func resize() {
    guard let height else { return }
    height.constant = height.constant == Self.heights[0] ? Self.heights[1] : Self.heights[0]
  }

  /// Pins the stack, block and native views, to the bottom of the screen, or back to the top.
  private func move() {
    guard let top, let bottom else { return }
    let toBottom = top.isActive
    top.isActive = !toBottom
    bottom.isActive = toBottom
  }

  /// Removes the block from the screen and adds it back in the same place, in one pass of the run loop each.
  private func reattach() {
    guard let block else { return }
    stack.removeArrangedSubview(block)
    block.removeFromSuperview()
    DispatchQueue.main.async { [weak self] in self?.stack.insertArrangedSubview(block, at: 0) }
  }

  func surfaceHost(_ host: any SurfaceHost, didChange state: SurfaceState) {
    SurfaceLogger.shared.surfaceHost(host, didChange: state)
    stateLabel.text = "Block state: \(describe(state))"
  }

  func surfaceHost(_ host: any SurfaceHost, didReport timings: SurfaceTimings) {
    SurfaceLogger.shared.surfaceHost(host, didReport: timings)
  }
}
