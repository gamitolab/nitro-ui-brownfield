import ShowcaseInstruments
import ShowcaseUI
import UIKit

/// Compare: the native list next to the Nitro UI list, linked scroll (`ScrollLink`) through an unsupported
/// lookup of the list's scroll view, the whole-process readouts and the stress controls. One settings object
/// drives both lists.
///
/// Link states: linked (the default once the lookup works), unlinked (the control), and unavailable: while
/// `TrailList` mounts or after it failed (the drawn note lines), or when the lookup finds no scroll view (the
/// `link-unavailable` callout, as before).
///
/// Layouts, chosen by size: portrait, a phone in landscape (Compare in landscape on a phone: the lists fill the height, the link control
/// and the readouts in a gutter between them) and a screen at least 1,000 pt wide (Compare on a wide screen: the lists and a panel with
/// the readouts, the settings in force and the last solo runs).
final class CompareViewController: UIViewController {
  // Made in viewDidLoad, not with the controller: the tab bar creates every root at launch, and the `TrailList` host
  // (its t0) must not exist before the first visit, nor before Home's card, the cold sample of the launch.
  private var nativeColumn: NativeListColumn!
  private var reactColumn: SurfaceListColumn!
  private var readouts: ProcessReadoutsView!
  private var linkToggle: LinkToggleView!
  private var unavailableCallout: UIView!
  private let linkState = ProbeLabel()
  private let linkWord = ProbeLabel()
  private let unsupportedLine = makeLabel(ScrollLink.unsupportedLookupLine, font: Typography.micro, color: Palette.muted)
  private let link = ScrollLink()
  /// The user's choice; linked by default.
  private var wantsLinked = true

  // The three layouts (portrait, landscape phone, tablet) move only constraints on the same two
  // columns: a column is never removed from the window, so the surface, the lookup and the link stay as they are.
  // Views that hold no surface (the readouts, the buttons) move between holders.
  private enum Layout: String { case portrait, landscape, tablet }
  private var layout: Layout?
  private let header = vstack([], spacing: Metrics.space2)
  private let bottom = vstack([], spacing: Metrics.space2)
  private let gutter = vstack([], spacing: 6, alignment: .center)
  private let panel = TabletPanelView()
  private var buttons: UIStackView!
  private var constraints: [Layout: [NSLayoutConstraint]] = [:]
  /// At this width or more Compare shows the tablet layout.
  static let tabletWidth: CGFloat = 1_000

  override func viewDidLoad() {
    super.viewDidLoad()
    title = Destination.compare.title
    navigationItem.largeTitleDisplayMode = .never
    view.backgroundColor = Palette.page
    view.accessibilityIdentifier = "screen.compare"
    nativeColumn = NativeListColumn()
    reactColumn = SurfaceListColumn()
    readouts = ProcessReadoutsView()

    let conditions = ConditionsView(ConditionsProbe.current(), style: .line)
    conditions.accessibilityIdentifier = "compare.conditions"
    let callout = makeToneCallout(
      title: nil,
      text: "Linked scroll is not available in this build. The lists scroll on their own; solo runs are started by hand.",
      tone: .lib)
    callout.accessibilityIdentifier = "compare.linkUnavailable"
    unavailableCallout = callout

    linkState.font = Typography.caption
    linkState.textColor = Palette.muted
    linkState.numberOfLines = 1
    linkState.adjustsFontForContentSizeCategory = true
    linkState.accessibilityIdentifier = "compare.linkState"
    // Read on demand by the device pass: the lookup's outcome and both offsets, never formatted per frame.
    linkState.probe = { [weak self] in self?.probe() ?? "" }
    unsupportedLine.accessibilityIdentifier = "compare.unsupportedLookup"
    linkWord.font = UIFont.monospacedSystemFont(ofSize: 11, weight: .medium)
    linkWord.textColor = Palette.muted
    linkWord.accessibilityIdentifier = "compare.linkWord"
    // In landscape the line above the lists is not drawn; the word in the gutter carries the same probe.
    linkWord.probe = { [weak self] in self?.probe() ?? "" }
    let linkLines = vstack([linkState, unsupportedLine], spacing: 2)
    for view in [conditions, callout, linkLines] { header.addArrangedSubview(view) }

    let link = LinkToggleView { [weak self] in self?.toggleLink() }
    linkToggle = link
    let stress = makeButton("Stress controls", style: .secondary, wide: true) { [weak self] in self?.openStressControls() }
    stress.accessibilityIdentifier = "compare.stressControls"
    let solo = makeButton("Start solo runs", style: .primary, wide: true) { [weak self] in self?.openSoloRuns() }
    solo.accessibilityIdentifier = "compare.startSoloRuns"
    buttons = UIStackView(arrangedSubviews: [stress, solo])
    buttons.distribution = .fillEqually
    buttons.spacing = Metrics.space2
    panel.onStartSoloRuns = { [weak self] in self?.openSoloRuns() }
    panel.onAbout = { [weak self] in self?.navigationController?.pushViewController(AboutNumbersViewController(), animated: true) }
    gutter.accessibilityIdentifier = "compare.gutter"

    for view in [header, nativeColumn!, reactColumn!, bottom, gutter, panel, link] as [UIView] {
      view.translatesAutoresizingMaskIntoConstraints = false
      self.view.addSubview(view)
    }
    makeConstraints()
    reactColumn.onChange = { [weak self] in self?.refreshLink() }
    refreshLink()
  }

  private func makeConstraints() {
    let safe = view.safeAreaLayoutGuide
    let native = nativeColumn!
    let react = reactColumn!
    let pinHeader = [
      header.topAnchor.constraint(equalTo: safe.topAnchor, constant: Metrics.space2),
      header.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: Metrics.space4),
      header.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -Metrics.space4),
    ]
    let seamToggle = [
      linkToggle.centerXAnchor.constraint(equalTo: native.trailingAnchor),
      linkToggle.topAnchor.constraint(equalTo: native.topAnchor, constant: 2),
    ]
    let equalColumns = [
      react.topAnchor.constraint(equalTo: native.topAnchor),
      react.bottomAnchor.constraint(equalTo: native.bottomAnchor),
      react.widthAnchor.constraint(equalTo: native.widthAnchor),
      native.leadingAnchor.constraint(equalTo: header.leadingAnchor),
    ]
    constraints[.portrait] = pinHeader + seamToggle + equalColumns + [
      native.topAnchor.constraint(equalTo: header.bottomAnchor, constant: Metrics.space2),
      native.trailingAnchor.constraint(equalTo: react.leadingAnchor),
      react.trailingAnchor.constraint(equalTo: header.trailingAnchor),
      native.heightAnchor.constraint(greaterThanOrEqualToConstant: 160),
      bottom.topAnchor.constraint(equalTo: native.bottomAnchor, constant: Metrics.space2),
      bottom.leadingAnchor.constraint(equalTo: header.leadingAnchor),
      bottom.trailingAnchor.constraint(equalTo: header.trailingAnchor),
      bottom.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -Metrics.space3),
    ]
    // The lists fill the height; the link control, its state word and the readouts sit in a 96 pt gutter.
    constraints[.landscape] = pinHeader + equalColumns + [
      native.topAnchor.constraint(equalTo: header.bottomAnchor, constant: Metrics.space2),
      native.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -Metrics.space2),
      gutter.leadingAnchor.constraint(equalTo: native.trailingAnchor),
      gutter.widthAnchor.constraint(equalToConstant: 96),
      gutter.topAnchor.constraint(equalTo: native.topAnchor),
      Self.high(gutter.bottomAnchor.constraint(lessThanOrEqualTo: native.bottomAnchor)),
      react.leadingAnchor.constraint(equalTo: gutter.trailingAnchor),
      react.trailingAnchor.constraint(equalTo: header.trailingAnchor),
      linkToggle.centerXAnchor.constraint(equalTo: gutter.centerXAnchor),
      linkToggle.topAnchor.constraint(equalTo: gutter.topAnchor),
    ]
    // The two lists on the left, the panel of 440 pt on the right.
    constraints[.tablet] = pinHeader + seamToggle + equalColumns + [
      native.topAnchor.constraint(equalTo: header.bottomAnchor, constant: Metrics.space3),
      native.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -Metrics.space6),
      native.trailingAnchor.constraint(equalTo: react.leadingAnchor),
      react.trailingAnchor.constraint(equalTo: panel.leadingAnchor, constant: -26),
      panel.widthAnchor.constraint(equalToConstant: 440),
      panel.trailingAnchor.constraint(equalTo: header.trailingAnchor),
      panel.topAnchor.constraint(equalTo: native.topAnchor),
      Self.high(panel.bottomAnchor.constraint(lessThanOrEqualTo: native.bottomAnchor)),
    ]
  }

  /// A limit the content may pass on a short screen rather than break the layout.
  private static func high(_ constraint: NSLayoutConstraint) -> NSLayoutConstraint {
    constraint.priority = .defaultHigh
    return constraint
  }

  override func viewWillLayoutSubviews() {
    super.viewWillLayoutSubviews()
    let size = view.bounds.size
    use(size.width >= Self.tabletWidth ? .tablet : (size.width > size.height ? .landscape : .portrait))
  }

  private func use(_ next: Layout) {
    guard next != layout else { return }
    if let layout { NSLayoutConstraint.deactivate(constraints[layout] ?? []) }
    layout = next
    // The holders that are not in use are emptied and hidden; their constraints are inactive.
    for holder in [bottom, gutter] { holder.arrangedSubviews.forEach { $0.removeFromSuperview() } }
    panel.setReadouts(nil)
    switch next {
    case .portrait:
      readouts.set(layout: .strip)
      bottom.addArrangedSubview(readouts)
      bottom.addArrangedSubview(buttons)
    case .landscape:
      readouts.set(layout: .gutter)
      let toggleSpace = UIView()
      toggleSpace.heightAnchor.constraint(equalToConstant: 40).isActive = true
      for view in [toggleSpace, linkWord, readouts!] as [UIView] { gutter.addArrangedSubview(view) }
      readouts.widthAnchor.constraint(equalTo: gutter.widthAnchor).isActive = true
    case .tablet:
      readouts.set(layout: .strip)
      panel.setReadouts(readouts)
      panel.refresh()
    }
    bottom.isHidden = next != .portrait
    gutter.isHidden = next != .landscape
    panel.isHidden = next != .tablet
    NSLayoutConstraint.activate(constraints[next] ?? [])
    // The design has no bottom bar in landscape: the lists get its height.
    setTabBarHidden(next == .landscape)
    // In landscape and on a tablet the stress controls are in the bar: the design has no button row there.
    var items = [UIBarButtonItem(title: "Solo run", primaryAction: UIAction { [weak self] _ in self?.openSoloRuns() })]
    items[0].accessibilityIdentifier = "compare.soloRun"
    if next != .portrait {
      let stress = UIBarButtonItem(title: "Stress", primaryAction: UIAction { [weak self] _ in self?.openStressControls() })
      stress.accessibilityIdentifier = "compare.stressBar"
      items.append(stress)
    }
    navigationItem.rightBarButtonItems = items
    view.accessibilityValue = next.rawValue
    refreshLink()
  }

  override func viewWillAppear(_ animated: Bool) {
    super.viewWillAppear(animated)
    panel.refresh()
    setTabBarHidden(layout == .landscape)
  }

  override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    setTabBarHidden(false)
  }

  private func setTabBarHidden(_ hidden: Bool) {
    guard let tabs = tabBarController else { return }
    if #available(iOS 18, *) {
      if tabs.isTabBarHidden != hidden { tabs.setTabBarHidden(hidden, animated: false) }
    } else {
      tabs.tabBar.isHidden = hidden
    }
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    readouts.start()
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    readouts.stop()
  }

  // MARK: - Link

  private enum LinkState { case linked, unlinked, mounting, failed, unavailable }

  private var linkStateNow: LinkState {
    switch reactColumn.slot.state {
    case .described, .mounting: return .mounting
    case .failed: return .failed
    case .closed, .suspended: return .unavailable
    case .live:
      switch reactColumn.lookup.outcome {
      case .waiting: return .mounting
      case .notFound: return .unavailable
      case .found: return wantsLinked ? .linked : .unlinked
      }
    }
  }

  /// Connects or disconnects the link and redraws the control and the lines after any change of the surface, the
  /// lookup, the settings or the user's choice.
  private func refreshLink() {
    let state = linkStateNow
    if (state == .linked || state == .unlinked), let list = reactColumn.lookup.scrollView {
      link.connect(native: nativeColumn.collectionView, react: list)
      link.isLinked = state == .linked
    } else {
      link.disconnect()
    }
    switch state {
    case .linked: linkToggle.show(.linked)
    case .unlinked: linkToggle.show(.unlinked)
    case .mounting, .failed, .unavailable: linkToggle.show(.disabled)
    }
    unavailableCallout.isHidden = state != .unavailable
    // In landscape the word under the link control says linked or unlinked; the lines above the lists are not drawn.
    linkState.superview?.isHidden = state == .unavailable || layout == .landscape
    linkWord.text = state == .linked ? "linked" : (state == .unlinked ? "unlinked" : "")
    unsupportedLine.isHidden = !(state == .linked || state == .unlinked)
    linkState.text =
      switch state {
      case .linked:
        CompareSettings.current.items == 0
          ? "Linked. Nothing to scroll while Items is 0." : "Linked. One gesture scrolls both lists."
      case .unlinked: "Unlinked. Each list scrolls on its own."
      case .mounting: "Waiting for TrailList to mount. The native list is ready."
      case .failed: "Link off. Only the native list scrolls."
      case .unavailable: ""
      }
  }

  private func toggleLink() {
    wantsLinked.toggle()
    refreshLink()
  }

  /// What the device pass reads from `compare.linkState`: the lookup's outcome, its attempts and class, and both
  /// content positions.
  private func probe() -> String {
    let lookup = reactColumn.lookup
    var parts = ["lookup \(lookup.outcome)", "attempts \(lookup.attempts)"]
    if let name = lookup.foundClassName { parts.append("class \(name)") }
    parts.append("native y \(Format.oneDecimal(Double(nativeColumn.collectionView.contentPosition)))")
    if let list = lookup.scrollView { parts.append("react y \(Format.oneDecimal(Double(list.contentPosition)))") }
    parts.append(link.isConnected ? (link.isLinked ? "linked" : "unlinked") : "not connected")
    // Where row 0 of each list starts, in window points (the rows must line up). The native list has no inset
    // above row 0; what `TrailList` draws above its first row is not visible from here.
    parts.append("native content y \(Format.oneDecimal(Double(nativeColumn.collectionView.convert(CGPoint.zero, to: nil).y)))")
    if let list = lookup.scrollView {
      parts.append("react content y \(Format.oneDecimal(Double(list.convert(CGPoint.zero, to: nil).y)))")
      parts.append("react inset top \(Format.oneDecimal(Double(list.adjustedContentInset.top)))")
    }
    parts.append("layout \(layout?.rawValue ?? "none")")
    return parts.joined(separator: " · ")
  }

  // MARK: - Settings and navigation

  private func apply(_ settings: CompareSettings) {
    CompareSettings.current = settings
    nativeColumn.apply(settings)
    reactColumn.apply(settings)
    // Both lists start again at the top: the native list leads again and the Nitro UI list takes its position.
    link.restart()
    refreshLink()
    panel.refresh()
  }

  private func openStressControls() {
    let controls = StressControlsViewController(
      settings: CompareSettings.current,
      onApply: { [weak self] settings in self?.apply(settings) })
    present(controls, animated: true)
  }

  private func openSoloRuns() {
    push(SoloRunViewController())
  }

  private func push(_ screen: UIViewController) {
    navigationController?.pushViewController(screen, animated: true)
  }
}

/// A label whose accessibility value is computed when it is read (the device pass), not on every change.
@MainActor
final class ProbeLabel: UILabel {
  var probe: (() -> String)?

  override var accessibilityValue: String? {
    get { probe?() }
    set {}
  }
}

/// The link control between the two columns: linked (filled, the link symbol), unlinked (outlined,
/// the link symbol struck through) and disabled (a dashed ring, not tappable).
@MainActor
final class LinkToggleView: UIControl {
  enum Mode { case linked, unlinked, disabled }

  private let ring = CAShapeLayer()
  private let icon = UIImageView(image: UIImage(systemName: "link"))
  private let strike = UIImageView(image: UIImage(systemName: "line.diagonal"))
  private var mode = Mode.disabled
  private let onToggle: () -> Void

  init(onToggle: @escaping () -> Void) {
    self.onToggle = onToggle
    super.init(frame: .zero)
    accessibilityIdentifier = "compare.link"
    isAccessibilityElement = true
    layer.cornerRadius = 20
    ring.fillColor = UIColor.clear.cgColor
    ring.lineWidth = Metrics.borderPlate
    layer.addSublayer(ring)
    for view in [icon, strike] {
      view.isUserInteractionEnabled = false
      view.translatesAutoresizingMaskIntoConstraints = false
      addSubview(view)
    }
    NSLayoutConstraint.activate([
      widthAnchor.constraint(equalToConstant: 40),
      heightAnchor.constraint(equalToConstant: 40),
      icon.centerXAnchor.constraint(equalTo: centerXAnchor),
      icon.centerYAnchor.constraint(equalTo: centerYAnchor),
      strike.centerXAnchor.constraint(equalTo: centerXAnchor),
      strike.centerYAnchor.constraint(equalTo: centerYAnchor),
    ])
    addAction(UIAction { [weak self] _ in
      guard let self, self.mode != .disabled else { return }
      self.onToggle()
    }, for: .touchUpInside)
    show(.disabled)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func show(_ state: Mode) {
    mode = state
    isEnabled = state != .disabled
    strike.isHidden = state != .unlinked
    icon.tintColor = state == .disabled ? Palette.muted : Palette.hostDeep
    strike.tintColor = Palette.hostDeep
    backgroundColor = state == .linked ? Palette.hostFill : (state == .disabled ? Palette.page : Palette.paper)
    accessibilityLabel =
      switch state {
      case .linked: "Linked. Tap to unlink the lists"
      case .unlinked: "Unlinked. Tap to link the lists"
      case .disabled: "Linking is not available"
      }
    accessibilityTraits = state == .disabled ? [.button, .notEnabled] : .button
    accessibilityValue =
      switch state {
      case .linked: "linked"
      case .unlinked: "unlinked"
      case .disabled: "disabled"
      }
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    ring.frame = bounds
    ring.path = UIBezierPath(ovalIn: bounds.insetBy(dx: 1, dy: 1)).cgPath
    ring.lineDashPattern = mode == .disabled ? [4, 3] : nil
    ring.strokeColor = (mode == .disabled ? Palette.muted : Palette.hostDeep).resolvedColor(with: traitCollection).cgColor
    // The linked control casts the small plate shadow of the design (an offset solid edge).
    layer.shadowColor = Palette.hostDeep.resolvedColor(with: traitCollection).cgColor
    layer.shadowOpacity = mode == .linked ? 1 : 0
    layer.shadowRadius = 0
    layer.shadowOffset = CGSize(width: 2, height: 2)
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    setNeedsLayout()
  }
}
