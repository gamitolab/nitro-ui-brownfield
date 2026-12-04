import ShowcaseUI
import UIKit

/// A native list row: a title, an optional value in mono, an optional chevron.
@MainActor func makeRow(_ title: String, value: String? = nil, chevron: Bool = false, identifier: String? = nil, action: (@MainActor () -> Void)? = nil) -> UIView {
  var views: [UIView] = [makeLabel(title, font: Typography.body, color: Palette.ink, lines: 1), UIView()]
  if let value { views.append(makeLabel(value, font: Typography.micro, color: Palette.muted, lines: 1)) }
  if chevron {
    let icon = UIImageView(image: UIImage(systemName: "chevron.right"))
    icon.tintColor = Palette.line
    views.append(icon)
  }
  let row = hstack(views)
  let control = UIControl()
  control.backgroundColor = Palette.paper
  control.layer.cornerRadius = Metrics.radiusControl
  row.isUserInteractionEnabled = false
  row.translatesAutoresizingMaskIntoConstraints = false
  control.addSubview(row)
  NSLayoutConstraint.activate([
    control.heightAnchor.constraint(greaterThanOrEqualToConstant: 48),
    row.topAnchor.constraint(equalTo: control.topAnchor, constant: Metrics.space3),
    row.bottomAnchor.constraint(equalTo: control.bottomAnchor, constant: -Metrics.space3),
    row.leadingAnchor.constraint(equalTo: control.leadingAnchor, constant: Metrics.space4),
    row.trailingAnchor.constraint(equalTo: control.trailingAnchor, constant: -Metrics.space4),
  ])
  control.accessibilityIdentifier = identifier
  control.accessibilityLabel = title
  control.isAccessibilityElement = true
  control.accessibilityTraits = .button
  if let action { control.addAction(UIAction { _ in action() }, for: .touchUpInside) }
  return control
}

/// One React block inside a native screen. Native code changes its props while it is on screen, makes it
/// fail and closes it.
final class EmbeddedViewController: StackScreen {
  private var units: TrailCard.Units = .km
  private var failing = false
  private var slot: SurfaceSlotView!
  private let stateRow = StateRowView()
  private let call = makeLabel(font: Typography.micro, color: Palette.hostDeep)
  private let caption = makeLabel(font: Typography.callout, color: Palette.muted)

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Trail of the day"
    navigationItem.largeTitleDisplayMode = .never
    view.accessibilityIdentifier = "screen.embedded"

    let header = vstack([makeLabel(Trails.all[0].name, font: Typography.title, color: Palette.ink),
                         makeLabel("This header is native.", font: Typography.caption, color: Palette.muted)], spacing: 2)
    let segmented = UISegmentedControl(items: ["km", "mi"])
    segmented.selectedSegmentIndex = 0
    segmented.accessibilityIdentifier = "embedded.units"
    segmented.addAction(UIAction { [weak self] action in
      guard let control = action.sender as? UISegmentedControl else { return }
      self?.setUnits(control.selectedSegmentIndex == 0 ? .km : .mi)
    }, for: .valueChanged)
    let unitsRow = hstack([makeLabel("Units", font: Typography.callout, color: Palette.ink), UIView(), segmented])

    slot = SurfaceSlotView(
      name: "TrailCard", height: 104,
      make: { [unowned self] in TrailCard.view(trailId: 1, units: units, fail: failing, colorScheme: scheme) },
      props: { [unowned self] in props() })
    slot.onState = { [weak self] state in self?.stateChanged(state) }
    slot.onRetry = { [weak self] in
      guard let self else { return }
      failing = false
      slot.update(props())  // a failed surface keeps valid props for its next retry()
    }

    let rows = vstack([
      makeRow("Show on the map", chevron: true),
      makeRow("Close the surface", value: "close()", identifier: "embedded.close") { [weak self] in self?.slot.close() },
      makeRow("Fail the surface", value: "renderException", identifier: "embedded.fail") { [weak self] in self?.fail() },
    ], spacing: 1)
    rows.layer.cornerRadius = Metrics.radiusControl
    rows.clipsToBounds = true
    call.isHidden = true
    call.accessibilityIdentifier = "embedded.call"
    caption.accessibilityIdentifier = "embedded.caption"

    [header, unitsRow, slot, stateRow, call, caption, rows,
     makeCallout(title: "Note", text: "Only the amber block is React. The header, the units control and these rows are native views of the host.")]
      .forEach(stack.addArrangedSubview)
    stateChanged(slot.state)
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    if isMovingFromParent, slot.host != nil {
      slot.close()
      SurfacesViewController.closedNotice = "TrailCard closed · host released"
    }
  }

  private var scheme: TrailCard.ColorScheme { traitCollection.isDark ? .dark : .light }

  private func props() -> SurfaceProps {
    TrailCard.props(trailId: 1, units: units, fail: failing, colorScheme: scheme)
  }

  private func setUnits(_ units: TrailCard.Units) {
    self.units = units
    slot.update(props())
    guard case .live = slot.state else { return }
    slot.setNote("props updated, no remount")
    call.text = "updateProps({ units: \"\(units == .km ? "km" : "mi")\" })"
    call.isHidden = false
    caption.text = "Same surface, same React root. Props changed, nothing remounted."
  }

  private func fail() {
    failing = true
    slot.update(props())
  }

  private func stateChanged(_ state: SurfaceState) {
    stateRow.show(state)
    call.isHidden = true
    switch state {
    case .described, .mounting: caption.text = "The native screen does not wait for React."
    case .live: caption.text = "The surface is mounted inside the host screen. The host owns its frame."
    case .failed: caption.text = "Only this surface failed. The host fallback shows and the rest of the screen carries on."
    case .closed, .suspended: caption.text = "Host view and React root released. The runtime stays alive by design."
    }
  }
}
