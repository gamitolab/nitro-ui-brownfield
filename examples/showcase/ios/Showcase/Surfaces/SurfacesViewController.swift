import ShowcaseUI
import UIKit

/// A native screen whose content is one vertical stack in a scroll view, on the page colour.
class StackScreen: UIViewController {
  let scrollView = UIScrollView()
  let stack = vstack([], spacing: Metrics.space4)

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = Palette.page
    scrollView.alwaysBounceVertical = true
    scrollView.keyboardDismissMode = .interactive
    scrollView.translatesAutoresizingMaskIntoConstraints = false
    stack.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(scrollView)
    scrollView.addSubview(stack)
    NSLayoutConstraint.activate([
      scrollView.topAnchor.constraint(equalTo: view.topAnchor),
      scrollView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      scrollView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      scrollView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      stack.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor, constant: Metrics.space4),
      stack.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor, constant: -Metrics.space6),
      stack.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: Metrics.space4),
      stack.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -Metrics.space4),
    ])
  }
}

/// The four hosting cases and the count of live surfaces, with X-ray.
final class SurfacesViewController: StackScreen {
  /// A line a case screen leaves when its surface closed, shown once as a banner here.
  static var closedNotice: String?

  private let strip = StatStripView()
  private let caption = makeLabel("Pick a case to see where the surface sits.", font: Typography.callout, color: Palette.muted)
  private let overlay = XRayOverlay()
  private var cards: [CaseCardView] = []
  private var inspector: UIView!
  private var banner: UIView?
  private var xrayOn = false

  override func viewDidLoad() {
    super.viewDidLoad()
    title = Destination.surfaces.title
    view.accessibilityIdentifier = "screen.surfaces"
    navigationItem.rightBarButtonItem = UIBarButtonItem(
      title: "X-ray", primaryAction: UIAction { [weak self] _ in self?.toggleXRay() })
    navigationItem.rightBarButtonItem?.accessibilityIdentifier = "surfaces.xray"

    cards = [
      CaseCardView(number: 1, kind: .embedded, title: "A block inside a native screen", caption: "SurfaceHostView") { [weak self] in
        self?.show(EmbeddedViewController())
      },
      CaseCardView(number: 2, kind: .pushed, title: "A full screen on the native stack", caption: "SurfaceViewController") { [weak self] in
        self?.show(PushedCaseViewController())
      },
      CaseCardView(number: 3, kind: .two, title: "Two surfaces alive at once", caption: "SurfaceHostView × 2") { [weak self] in
        self?.show(TwoSurfacesViewController())
      },
      CaseCardView(number: 4, kind: .sheet, title: "A surface in a sheet", caption: "inside a native sheet") { [weak self] in
        self?.show(SheetCaseViewController())
      },
    ]
    let rows = [hstack([cards[0], cards[1]], spacing: Metrics.space3, alignment: .fill),
                hstack([cards[2], cards[3]], spacing: Metrics.space3, alignment: .fill)]
    rows.forEach { $0.distribution = .fillEqually }

    let chevron = UIImageView(image: UIImage(systemName: "chevron.right"))
    chevron.tintColor = Palette.libDeep
    let inspectorRow = hstack([makeLabel("Lifecycle inspector: what is alive right now", font: Typography.heading, color: Palette.libDeep), chevron])
    let inspector = PlateView(content: inspectorRow, fill: Palette.libFill, edge: Palette.lib)
    inspector.accessibilityIdentifier = "surfaces.inspector"
    inspector.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(openInspector)))
    self.inspector = inspector

    [strip, caption, rows[0], rows[1], inspector].forEach(stack.addArrangedSubview)

    overlay.translatesAutoresizingMaskIntoConstraints = false
    overlay.isHidden = true
    view.addSubview(overlay)
    NSLayoutConstraint.activate([
      overlay.topAnchor.constraint(equalTo: view.topAnchor),
      overlay.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      overlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      overlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),
    ])
    scrollView.delegate = self
  }

  override func viewWillAppear(_ animated: Bool) {
    super.viewWillAppear(animated)
    strip.refresh()
  }

  // The notice is read in viewDidAppear: on a pop, this screen's viewWillAppear runs before the popped screen's
  // viewDidDisappear, which is where the notice is written.
  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    strip.refresh()
    banner?.removeFromSuperview()
    banner = nil
    if let notice = Self.closedNotice {
      Self.closedNotice = nil
      let banner = makeBanner("\(notice) · \(SurfaceRegistry.shared.live.count) live surfaces")
      banner.accessibilityIdentifier = "surfaces.closedBanner"
      stack.insertArrangedSubview(banner, at: 0)
      self.banner = banner
    }
  }

  private func show(_ screen: UIViewController) {
    navigationController?.pushViewController(screen, animated: true)
  }

  @objc private func openInspector() { show(LifecycleViewController()) }

  private func toggleXRay() {
    xrayOn.toggle()
    overlay.isHidden = !xrayOn
    caption.text = xrayOn ? "Nothing here is React yet." : "Pick a case to see where the surface sits."
    caption.font = xrayOn ? UIFont.systemFont(ofSize: 14, weight: .semibold) : Typography.callout
    caption.textColor = xrayOn ? Palette.ink : Palette.muted
    navigationItem.rightBarButtonItem?.isSelected = xrayOn
    // The legend and caption change the layout: settle it first so the outlines are not drawn at the old positions.
    view.layoutIfNeeded()
    overlay.show(([strip] + cards + [inspector]).map { (view: $0, owner: .native) })
  }
}

extension SurfacesViewController: UIScrollViewDelegate {
  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    if xrayOn { overlay.setNeedsLayout() }
  }
}
