import ShowcaseInstruments
import ShowcaseUI
import UIKit

/// A full-screen surface on the native stack. `TrailDetail` is a `SurfaceViewController`, added as a child of
/// this native screen, whose bottom band shows its state. "Cover with Map" pushes a native screen over it: the
/// surface stays live. Leaving the screen, or "Close surface", closes it.
final class PushedCaseViewController: UIViewController {
  private var surface: SurfaceViewController?
  private let tracker = SurfaceTracker(name: "TrailDetail")
  private let tag = SurfaceTagView(name: "TrailDetail")
  private let stateRow = StateRowView()
  private let caption = makeLabel(font: Typography.callout, color: Palette.muted)
  private var mountedNote: String?
  /// False when another screen than Surfaces pushed it (Home's "Details"): no closed banner is left for Surfaces.
  var leavesClosedNotice = true

  override func viewDidLoad() {
    super.viewDidLoad()
    title = Trails.all[0].name
    navigationItem.largeTitleDisplayMode = .never
    view.backgroundColor = Palette.page
    view.accessibilityIdentifier = "screen.pushed"

    tracker.onState = { [weak self] state in self?.stateChanged(state) }
    tracker.onSample = { [weak self] sample in
      self?.mountedNote = "mounted in \(Format.mountTime(sample.totalMs))"
      self?.stateChanged(self?.tracker.state ?? .described)
    }
    tracker.willCreateHost()
    let surface = TrailDetail.viewController(trailId: 1, colorScheme: traitCollection.isDark ? .dark : .light)
    tracker.attach(surface)
    self.surface = surface

    let container = UIView()
    container.layer.cornerRadius = Metrics.radiusControl
    container.layer.borderWidth = Metrics.borderPlate
    container.layer.borderColor = Palette.react.resolvedColor(with: traitCollection).cgColor
    container.clipsToBounds = true
    addChild(surface)
    surface.view.translatesAutoresizingMaskIntoConstraints = false
    container.addSubview(surface.view)
    surface.didMove(toParent: self)

    let cover = makeButton("Cover with Map", style: .ghost) { [weak self] in
      self?.navigationController?.pushViewController(MapViewController(), animated: true)
    }
    cover.accessibilityIdentifier = "pushed.cover"
    let close = makeButton("Close surface", style: .ghost) { [weak self] in self?.closeSurface() }
    close.accessibilityIdentifier = "pushed.close"
    caption.accessibilityIdentifier = "pushed.caption"
    let band = vstack([stateRow, caption, hstack([cover, close])], spacing: Metrics.space2, alignment: .leading)
    band.backgroundColor = Palette.paper

    let column = vstack([tag, container, band], spacing: Metrics.space2)
    column.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(column)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: Metrics.space3),
      column.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -Metrics.space2),
      column.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: Metrics.space4),
      column.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -Metrics.space4),
      surface.view.topAnchor.constraint(equalTo: container.topAnchor, constant: Metrics.borderPlate),
      surface.view.bottomAnchor.constraint(equalTo: container.bottomAnchor, constant: -Metrics.borderPlate),
      surface.view.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: Metrics.borderPlate),
      surface.view.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -Metrics.borderPlate),
    ])
    stateChanged(surface.state)
  }

  override func viewWillAppear(_ animated: Bool) {
    super.viewWillAppear(animated)
    if case .live = tracker.state { stateChanged(.live) }
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    if isMovingFromParent { release() }
    else if case .live = tracker.state {
      // Covered by the native Map screen: the surface stays live.
      caption.text = "Covered by a native screen. Still live: nothing unmounts, scroll position stays."
    }
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    guard traitCollection.userInterfaceStyle != previousTraitCollection?.userInterfaceStyle else { return }
    try? surface?.updateProps(TrailDetail.props(trailId: 1, colorScheme: traitCollection.isDark ? .dark : .light))
  }

  private func closeSurface() {
    release()
    navigationController?.popViewController(animated: true)
  }

  private func release() {
    guard let surface else { return }
    surface.close()
    surface.willMove(toParent: nil)
    surface.view.removeFromSuperview()
    surface.removeFromParent()
    self.surface = nil
    SurfaceRegistry.shared.sweep()
    if leavesClosedNotice { SurfacesViewController.closedNotice = "TrailDetail closed · host released" }
  }

  private func stateChanged(_ state: SurfaceState) {
    stateRow.show(state)
    tag.show(state, note: mountedNote, measured: true)
    switch state {
    case .described, .mounting: caption.text = "The host pushed the screen. The surface is mounting inside it."
    case .live: caption.text = "TrailDetail fills the pushed screen. The top bar is the host's."
    case .failed(let failure): caption.text = "TrailDetail failed: \(SurfaceSlotView.cause(failure))."
    case .closed, .suspended: caption.text = "Closed: host released."
    }
  }
}

/// The native screen that covers the surface in the pushed case.
final class MapViewController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Map"
    navigationItem.largeTitleDisplayMode = .never
    view.backgroundColor = Palette.hostFill
    view.accessibilityIdentifier = "screen.map"
    let tag = TagLabel("native", tone: .host)
    let text = makeLabel("A native screen on top. The surface under it is still live.", font: Typography.callout, color: Palette.hostDeep)
    let column = vstack([tag, text], spacing: Metrics.space2, alignment: .leading)
    column.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(column)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: Metrics.space4),
      column.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: Metrics.space4),
      column.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -Metrics.space4),
    ])
  }
}
