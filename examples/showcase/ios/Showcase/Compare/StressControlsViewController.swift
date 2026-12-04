import UIKit

/// The stress controls, in a native sheet with a grabber. The controls edit a draft; "Apply"
/// closes the sheet and hands the draft to Compare, which gives the same settings to both lists. The video layouts
/// are Compare itself: it lays the lists out side by side in landscape and on a wide screen.
final class StressControlsViewController: UIViewController {
  private var draft: CompareSettings
  private let onApply: (CompareSettings) -> Void
  private var itemButtons: [UIButton] = []

  init(settings: CompareSettings, onApply: @escaping (CompareSettings) -> Void) {
    draft = settings
    self.onApply = onApply
    super.init(nibName: nil, bundle: nil)
    if let sheet = sheetPresentationController {
      sheet.detents = [.custom(identifier: .init("stress")) { _ in 560 }, .large()]
      sheet.prefersGrabberVisible = true
      sheet.preferredCornerRadius = 20
    }
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = Palette.paper
    view.accessibilityIdentifier = "screen.stressControls"

    let title = makeLabel("Stress controls", font: Typography.title, lines: 1)

    itemButtons = CompareSettings.itemOptions.map { count in
      let button = UIButton(configuration: .bordered(), primaryAction: UIAction { [weak self] _ in
        self?.draft.items = count
        self?.refreshItems()
      })
      button.accessibilityIdentifier = "stress.items.\(count)"
      return button
    }
    let itemsRow = hstack(itemButtons + [UIView()], spacing: Metrics.space2)
    refreshItems()

    let cell = segmented(["Text", "Image"], selected: draft.cell == .text ? 0 : 1, identifier: "stress.cell") { [weak self] index in
      self?.draft.cell = index == 0 ? .text : .image
    }
    let speed = segmented(["Slow", "Fast"], selected: draft.speed == .slow ? 0 : 1, identifier: "stress.speed") { [weak self] index in
      self?.draft.speed = index == 0 ? .slow : .fast
    }
    let lengths = CompareSettings.runLengthOptions
    let length = segmented(lengths.map { "\(Int($0)) s" }, selected: lengths.firstIndex(of: draft.runLengthS) ?? 1,
                           identifier: "stress.length") { [weak self] index in
      self?.draft.runLengthS = lengths[index]
    }

    let apply = makeButton("Apply", style: .primary, wide: true) { [weak self] in
      guard let self else { return }
      let settings = draft
      dismiss(animated: true) { self.onApply(settings) }
    }
    apply.accessibilityIdentifier = "stress.apply"
    let videoLabel = makeLabel("VIDEO LAYOUT", font: Typography.micro, color: Palette.muted, lines: 1)
    let videoLine = makeLabel("Turn the phone to landscape for the lists side by side; a tablet shows the wide layout.",
                              font: Typography.caption, color: Palette.muted)
    videoLine.accessibilityIdentifier = "stress.videoLayout"

    let column = vstack([
      title,
      group("Items", note: "same on both lists", control: itemsRow),
      group("Cell", note: "image or text", control: cell),
      group("Scroll speed", note: "solo runs and fling", control: speed),
      group("Run length", note: "solo runs", control: length),
      makeLabel("Both lists always get the same settings.", font: Typography.caption, color: Palette.muted),
      apply,
      vstack([videoLabel, videoLine], spacing: 2),
    ], spacing: 14)
    column.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(column)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: view.topAnchor, constant: Metrics.space6),
      column.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: Metrics.space4),
      column.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -Metrics.space4),
    ])
  }

  private func refreshItems() {
    for (button, count) in zip(itemButtons, CompareSettings.itemOptions) {
      let on = count == draft.items
      var configuration: UIButton.Configuration = on ? .filled() : .bordered()
      configuration.title = CompareSettings.itemsText(count)
      configuration.cornerStyle = .capsule
      configuration.baseBackgroundColor = on ? Palette.host : Palette.hostFill
      configuration.baseForegroundColor = on ? Palette.on : Palette.hostDeep
      configuration.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 12, bottom: 6, trailing: 12)
      button.configuration = configuration
      button.isSelected = on
      button.accessibilityValue = on ? "selected" : nil
    }
  }

  private func group(_ name: String, note: String, control: UIView) -> UIView {
    let header = hstack([makeLabel(name, font: UIFont.systemFont(ofSize: 13, weight: .semibold), lines: 1), UIView(),
                         makeLabel(note, font: UIFont.monospacedSystemFont(ofSize: 12, weight: .regular), color: Palette.muted, lines: 1)],
                        alignment: .firstBaseline)
    return vstack([header, control], spacing: 6)
  }

  private func segmented(_ items: [String], selected: Int, identifier: String, changed: @escaping @MainActor (Int) -> Void) -> UISegmentedControl {
    let control = UISegmentedControl(items: items)
    control.selectedSegmentIndex = selected
    control.accessibilityIdentifier = identifier
    control.addAction(UIAction { action in
      guard let control = action.sender as? UISegmentedControl else { return }
      changed(control.selectedSegmentIndex)
    }, for: .valueChanged)
    return control
  }
}
