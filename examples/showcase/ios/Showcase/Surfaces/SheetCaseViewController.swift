import ShowcaseUI
import UIKit

/// A surface presented in a native sheet. A native list of trails; a row opens a sheet whose content is the
/// compact `TrailDetail` surface. Dismissing the sheet closes the surface.
final class SheetCaseViewController: StackScreen {
  private var banner: UIView?
  private var lastTrailId = 1

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Trails"
    navigationItem.largeTitleDisplayMode = .never
    view.accessibilityIdentifier = "screen.sheet"
    for (index, trail) in Trails.all.prefix(6).enumerated() {
      let row = NativeTrailRow(trail: trail)
      row.accessibilityIdentifier = "sheet.row.\(index + 1)"
      row.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(rowTapped(_:))))
      row.tag = trail.id
      stack.addArrangedSubview(row)
    }
  }

  @objc private func rowTapped(_ recognizer: UITapGestureRecognizer) {
    open(trailId: recognizer.view?.tag ?? 1)
  }

  private func open(trailId: Int) {
    banner?.removeFromSuperview()
    banner = nil
    lastTrailId = trailId
    let sheet = TrailSheetViewController(trailId: trailId)
    sheet.onClosed = { [weak self] in self?.showClosed() }
    if let presentation = sheet.sheetPresentationController {
      presentation.detents = [.medium()]
      presentation.prefersGrabberVisible = true
      presentation.preferredCornerRadius = Metrics.radiusPlate
    }
    present(sheet, animated: true)
  }

  private func showClosed() {
    let banner = makeBanner("TrailDetail closed · host released · \(SurfaceRegistry.shared.live.count) live surfaces",
                            action: ("Open again", { [weak self] in self?.open(trailId: self?.lastTrailId ?? 1) }))
    banner.accessibilityIdentifier = "sheet.closedBanner"
    stack.insertArrangedSubview(banner, at: 0)
    self.banner = banner
  }
}

/// The native sheet of the sheet case, holding the compact `TrailDetail` surface.
final class TrailSheetViewController: UIViewController {
  private let trailId: Int
  private var slot: SurfaceSlotView!
  private let stateRow = StateRowView()
  private let caption = makeLabel(font: Typography.callout, color: Palette.muted)
  var onClosed: (() -> Void)?

  init(trailId: Int) {
    self.trailId = trailId
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = Palette.page
    view.accessibilityIdentifier = "screen.trailSheet"
    slot = SurfaceSlotView(
      name: "TrailDetail", height: 190,
      make: { [unowned self] in TrailDetail.view(trailId: Double(trailId), compact: true, colorScheme: scheme) },
      props: { [unowned self] in TrailDetail.props(trailId: Double(trailId), compact: true, colorScheme: scheme) })
    slot.onState = { [weak self] state in self?.stateChanged(state) }
    let column = vstack([slot, stateRow, caption], spacing: Metrics.space2)
    column.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(column)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: view.topAnchor, constant: Metrics.space6),
      column.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: Metrics.space4),
      column.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -Metrics.space4),
    ])
    stateChanged(slot.state)
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    guard isBeingDismissed, slot.host != nil else { return }
    slot.close()
    onClosed?()
  }

  private var scheme: TrailDetail.ColorScheme { traitCollection.isDark ? .dark : .light }

  private func stateChanged(_ state: SurfaceState) {
    stateRow.show(state)
    switch state {
    case .described, .mounting: caption.text = "The sheet is up. The surface is mounting inside it."
    case .live: caption.text = "TrailDetail in a compact form. The sheet itself is native."
    case .failed(let failure): caption.text = "TrailDetail failed: \(SurfaceSlotView.cause(failure))."
    case .closed, .suspended: caption.text = "Closed: host released."
    }
  }
}
