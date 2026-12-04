import ShowcaseUI
import UIKit

/// Native controls change a React list through `updateProps`. The list filters and converts without a
/// remount; every change is one `updateProps` call, counted by the host.
final class NativeDrivesReactViewController: StackScreen {
  private var units: TrailList.Units = .km
  private var maxKm: Double = 25
  private var easyOnly = false
  private var updates = 0
  private var slot: SurfaceSlotView!
  private let maxLabel = makeLabel("25 km", font: Typography.numberSmall, color: Palette.hostDeep, lines: 1)
  private let call = makeLabel("No updateProps call yet.", font: Typography.micro, color: Palette.muted)

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Native drives React"
    navigationItem.largeTitleDisplayMode = .never
    view.accessibilityIdentifier = "screen.nativeDrivesReact"

    let segmented = UISegmentedControl(items: ["km", "mi"])
    segmented.selectedSegmentIndex = 0
    segmented.accessibilityIdentifier = "drives.units"
    segmented.addAction(UIAction { [weak self] action in
      guard let control = action.sender as? UISegmentedControl else { return }
      self?.units = control.selectedSegmentIndex == 0 ? .km : .mi
      self?.changed()
    }, for: .valueChanged)
    let slider = UISlider()
    slider.minimumValue = 4
    slider.maximumValue = 25
    slider.value = 25
    slider.isContinuous = false
    slider.accessibilityIdentifier = "drives.maxKm"
    slider.addAction(UIAction { [weak self] action in
      guard let control = action.sender as? UISlider else { return }
      control.value = control.value.rounded()
      self?.maxKm = Double(control.value)
      self?.changed()
    }, for: .valueChanged)
    let toggle = UISwitch()
    toggle.accessibilityIdentifier = "drives.easyOnly"
    toggle.addAction(UIAction { [weak self] action in
      self?.easyOnly = (action.sender as? UISwitch)?.isOn ?? false
      self?.changed()
    }, for: .valueChanged)

    let controls = vstack([
      TagLabel("native", tone: .host),
      hstack([makeLabel("Units", font: Typography.callout), UIView(), segmented]),
      hstack([makeLabel("Longest distance", font: Typography.callout), UIView(), maxLabel]),
      slider,
      hstack([makeLabel("Easy trails only", font: Typography.callout), UIView(), toggle]),
    ], spacing: Metrics.space3, alignment: .fill)
    controls.arrangedSubviews.first?.setContentHuggingPriority(.required, for: .horizontal)
    let plate = PlateView(content: controls, fill: Palette.hostFill, edge: Palette.host)
    call.accessibilityIdentifier = "drives.call"
    let callBox = PlateView(content: call, fill: Palette.paper, edge: Palette.host, padding: Metrics.space3)

    slot = SurfaceSlotView(
      name: "TrailList", height: 280,
      make: { [unowned self] in
        TrailList.view(items: 10, cell: .image, units: units, maxKm: maxKm, easyOnly: easyOnly, colorScheme: scheme)
      },
      props: { [unowned self] in props() })
    slot.onState = { [weak self] _ in self?.refreshNote() }
    // React calling native has no public channel today; the block opens the preview.
    let upcoming = UpcomingView(
      heading: "React calls native", text: "Needs the typed contract. Not in this release.",
      link: ("See the typed contract", "drives.openContract", { [weak self] in
        self?.navigationController?.pushViewController(ContractPreviewViewController(), animated: true)
      }))
    upcoming.accessibilityIdentifier = "drives.upcoming"
    [plate, callBox, slot, upcoming].forEach(stack.addArrangedSubview)
    refreshNote()
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    if isMovingFromParent, slot.host != nil { slot.close() }
  }

  private var scheme: TrailList.ColorScheme { traitCollection.isDark ? .dark : .light }

  private func props() -> SurfaceProps {
    TrailList.props(items: 10, cell: .image, units: units, maxKm: maxKm, easyOnly: easyOnly, colorScheme: scheme)
  }

  private func changed() {
    let km = Int(maxKm)
    maxLabel.text = units == .km ? "\(km) km" : "\(km) km (\(Int((maxKm * 0.621371).rounded())) mi)"
    slot.update(props())
    updates += 1
    call.text = "updateProps({ units: \"\(units == .km ? "km" : "mi")\", maxKm: \(km), easyOnly: \(easyOnly) })"
    call.textColor = Palette.hostDeep
    refreshNote()
  }

  private func refreshNote() {
    slot.setNote("props updated \(updates) \(updates == 1 ? "time" : "times")\(updates > 0 ? ", no remount" : "")")
  }
}
