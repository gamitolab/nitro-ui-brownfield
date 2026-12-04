import ShowcaseUI
import UIKit

/// The links under the Interplay title: one chip per screen of the section, the current one in host blue.
@MainActor func makeInterplayNav(active: String, open: @escaping @MainActor (String) -> Void) -> UIView {
  func chip(_ title: String) -> UIButton {
    var configuration = UIButton.Configuration.bordered()
    configuration.title = title
    configuration.cornerStyle = .capsule
    configuration.baseBackgroundColor = title == active ? Palette.hostFill : Palette.paper
    configuration.baseForegroundColor = title == active ? Palette.hostDeep : Palette.muted
    let button = UIButton(configuration: configuration, primaryAction: UIAction { _ in open(title) })
    button.accessibilityIdentifier = "interplay.nav.\(title)"
    return button
  }
  let first = hstack([chip("Keyboard"), chip("Native drives React")], spacing: Metrics.space2)
  let second = hstack([chip("Back"), chip("Developer loop")], spacing: Metrics.space2)
  // Fill alignment: a centre-aligned row only weakly holds its height, which left this layout ambiguous and let the
  // rows stretch.
  first.alignment = .fill
  second.alignment = .fill
  return vstack([first, second], spacing: Metrics.space2, alignment: .leading)
}

/// A React text field (`TrailNotes`) with the system keyboard, and a native bar that sits on the keyboard.
/// Native code cannot read the field, so "Save note" asks React to save through `updateProps` (`saveRequest`).
/// This is also the root of the Interplay tab: its links open native drives React and the planner.
final class InterplayViewController: UIViewController {
  /// A line the planner leaves when the planner surface closed, shown once here.
  static var plannerNotice: String?
  /// Off by default: `useKeyboardInset` in this embedded surface is the suspected cause of a stretched layout.
  /// The user default `keyboardInsetProbe` (or the launch argument `-keyboardInsetProbe YES`) turns
  /// it on, to check that cause on a device.
  static var keyboardInsetProbe: Bool { UserDefaults.standard.bool(forKey: "keyboardInsetProbe") }

  private let stack = vstack([], spacing: Metrics.space4)
  private var slot: SurfaceSlotView!
  private let stateRow = StateRowView()
  private var saveRequests = 0
  private var notice: UIView?

  override func viewDidLoad() {
    super.viewDidLoad()
    title = Destination.interplay.title
    view.backgroundColor = Palette.page
    view.accessibilityIdentifier = "screen.interplay"

    slot = SurfaceSlotView(
      name: "TrailNotes", height: 260,
      make: { [unowned self] in TrailNotes.view(trailId: 1, saveRequest: Double(saveRequests), showKeyboardInset: Self.keyboardInsetProbe, colorScheme: scheme) },
      props: { [unowned self] in props() })
    slot.onState = { [weak self] state in self?.stateRow.show(state) }

    let nav = makeInterplayNav(active: "Keyboard") { [weak self] title in self?.open(title) }
    stack.addArrangedSubview(nav)

    let save = makeButton("Save note", style: .primary, wide: true) { [weak self] in self?.saveNote() }
    save.accessibilityIdentifier = "interplay.saveNote"
    let bar = UIView()
    bar.backgroundColor = Palette.paper
    bar.layer.shadowColor = UIColor.black.cgColor
    bar.layer.shadowOpacity = 0.08
    bar.layer.shadowRadius = 6
    bar.accessibilityIdentifier = "interplay.bar"
    save.translatesAutoresizingMaskIntoConstraints = false
    bar.addSubview(save)

    // No scroll view: the content fits, and the bar stays on the keyboard. When the keyboard is up, the bar covers the
    // lower part of the stack; the note field stays above it.
    [stack, slot, stateRow, bar].forEach {
      $0.translatesAutoresizingMaskIntoConstraints = false
      view.addSubview($0)
    }
    NSLayoutConstraint.activate([
      stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: Metrics.space4),
      stack.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: Metrics.space4),
      stack.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -Metrics.space4),
      // The slot and the state row are pinned below the stack, not arranged in it, so nothing can stretch them.
      slot.topAnchor.constraint(equalTo: stack.bottomAnchor, constant: Metrics.space4),
      slot.leadingAnchor.constraint(equalTo: stack.leadingAnchor),
      slot.trailingAnchor.constraint(equalTo: stack.trailingAnchor),
      stateRow.topAnchor.constraint(equalTo: slot.bottomAnchor, constant: Metrics.space2),
      stateRow.leadingAnchor.constraint(equalTo: stack.leadingAnchor),
      // The bar sits on the keyboard when it is up, and on the tab bar when it is not.
      bar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      bar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      bar.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
      bar.heightAnchor.constraint(equalToConstant: 64),
      save.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: Metrics.space4),
      save.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -Metrics.space4),
      save.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
    ])
  }

  // The notice is read in viewDidAppear: on a pop, this screen's viewWillAppear runs before the popped screen's
  // viewDidDisappear, which is where the notice is written.
  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    notice?.removeFromSuperview()
    notice = nil
    if let text = Self.plannerNotice {
      Self.plannerNotice = nil
      let plate = makeBanner(text)
      plate.accessibilityIdentifier = "interplay.plannerNotice"
      stack.insertArrangedSubview(plate, at: 1)
      notice = plate
    }
  }

  private var scheme: TrailNotes.ColorScheme { traitCollection.isDark ? .dark : .light }

  private func props() -> SurfaceProps {
    TrailNotes.props(trailId: 1, saveRequest: Double(saveRequests), showKeyboardInset: Self.keyboardInsetProbe, colorScheme: scheme)
  }

  private func saveNote() {
    saveRequests += 1
    slot.update(props())
  }

  private func open(_ title: String) {
    switch title {
    case "Native drives React": navigationController?.pushViewController(NativeDrivesReactViewController(), animated: true)
    case "Back": navigationController?.pushViewController(PlannerViewController(), animated: true)
    case "Developer loop": navigationController?.pushViewController(DevLoopViewController(), animated: true)
    default: break
    }
  }
}
