import ShowcaseUI
import UIKit

/// Back inside a surface with inner steps, then out to native. `TrailPlanner` is a `SurfaceViewController`
/// with a navigation stack inside it (two steps), added as a child of this native screen. Whether the host's back
/// chevron and the edge swipe go to the inner step first is what this screen shows.
final class PlannerViewController: UIViewController {
  private var surface: SurfaceViewController?
  private let tracker = SurfaceTracker(name: "TrailPlanner")
  private let tag = SurfaceTagView(name: "TrailPlanner")

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Trail planner"
    navigationItem.largeTitleDisplayMode = .never
    view.backgroundColor = Palette.page
    view.accessibilityIdentifier = "screen.planner"

    let stackRow = hstack([makeLabel("NATIVE STACK", font: Typography.micro, color: Palette.hostDeep),
                           TagLabel("Interplay", tone: .host), makeLabel("›", font: Typography.callout, color: Palette.muted),
                           TagLabel("TrailPlanner", tone: .react)])
    let strip = PlateView(content: vstack([stackRow, makeLabel("Back: the chevron or an edge swipe.", font: Typography.caption, color: Palette.muted)],
                                          spacing: Metrics.space2),
                          fill: Palette.hostFill, edge: Palette.host, padding: Metrics.space3)

    tracker.onState = { [weak self] state in self?.tag.show(state, note: nil) }
    tracker.willCreateHost()
    let surface = TrailPlanner.viewController(trailId: 2, colorScheme: traitCollection.isDark ? .dark : .light)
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

    let column = vstack([strip, tag, container], spacing: Metrics.space2)
    column.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(column)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: Metrics.space3),
      column.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -Metrics.space3),
      column.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: Metrics.space4),
      column.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -Metrics.space4),
      surface.view.topAnchor.constraint(equalTo: container.topAnchor),
      surface.view.bottomAnchor.constraint(equalTo: container.bottomAnchor),
      surface.view.leadingAnchor.constraint(equalTo: container.leadingAnchor),
      surface.view.trailingAnchor.constraint(equalTo: container.trailingAnchor),
    ])
    tag.show(surface.state, note: nil)
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    guard isMovingFromParent, let surface else { return }
    surface.close()
    self.surface = nil
    SurfaceRegistry.shared.sweep()
    InterplayViewController.plannerNotice = "Back left the surface · TrailPlanner closed"
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    guard traitCollection.userInterfaceStyle != previousTraitCollection?.userInterfaceStyle else { return }
    try? surface?.updateProps(TrailPlanner.props(trailId: 2, colorScheme: traitCollection.isDark ? .dark : .light))
  }
}
