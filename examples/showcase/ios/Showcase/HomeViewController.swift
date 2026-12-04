import ShowcaseInstruments
import ShowcaseUI
import UIKit

/// Home: a native screen with one React card (`TrailCard`), the ways into the other sections, and the runtime,
/// bundle and build of this session. X-ray outlines who owns each region.
///
/// Under the `.lazy` boot policy the card is the first surface after launch, so its time to show is the cold sample
/// of this launch: it goes to the cold-sample log and its total is the card's "mounted in".
final class HomeViewController: StackScreen {
  private let overlay = XRayOverlay()
  private let legend = hstack([TagLabel("host", tone: .host), TagLabel("library", tone: .lib),
                               TagLabel("runtime", tone: .runtime), TagLabel("React", tone: .react), UIView()])
  private let headline = makeLabel("This screen is native.\nThe card below is React.",
                                   font: UIFontMetrics(forTextStyle: .title1).scaledFont(for: .systemFont(ofSize: 24, weight: .bold)))
  private var card: TrailCardBlock!
  private var rows: UIView!
  private var chips: UIView!
  private let runtimeChip = TagLabel("runtime not started", tone: .runtime)
  private var xrayOn = false

  override func viewDidLoad() {
    super.viewDidLoad()
    navigationItem.title = "Trails"  // the tab keeps its own title, "Home"
    navigationItem.backButtonTitle = "Home"
    view.accessibilityIdentifier = "screen.home"
    navigationItem.rightBarButtonItem = UIBarButtonItem(
      title: "X-ray", primaryAction: UIAction { [weak self] _ in self?.toggleXRay() })
    navigationItem.rightBarButtonItem?.accessibilityIdentifier = "home.xray"

    legend.accessibilityIdentifier = "home.xrayLegend"
    legend.isHidden = true
    headline.accessibilityIdentifier = "home.headline"

    card = TrailCardBlock()
    card.onDetails = { [weak self] in
      let detail = PushedCaseViewController()
      detail.leavesClosedNotice = false
      self?.navigationController?.pushViewController(detail, animated: true)
    }
    card.onLayoutChange = { [weak self] in self?.relayoutXRay() }

    rows = vstack([
      makeRow("Compare the two lists", chevron: true, identifier: "home.row.compare") { [weak self] in self?.go(.compare) },
      makeRow("See the behaviour charts", chevron: true, identifier: "home.row.charts") { [weak self] in self?.go(.charts) },
      makeRow("Host a surface four ways", chevron: true, identifier: "home.row.surfaces") { [weak self] in self?.go(.surfaces) },
      makeRow("Native and React together", chevron: true, identifier: "home.row.interplay") { [weak self] in self?.go(.interplay) },
    ], spacing: 1)
    rows.layer.cornerRadius = Metrics.radiusControl
    rows.clipsToBounds = true
    rows.backgroundColor = Palette.hairline

    let conditions = ConditionsProbe.current()
    runtimeChip.accessibilityIdentifier = "home.chip.runtime"
    let bundleChip = TagLabel("bundle \(ConditionsView.bundle(conditions))", tone: .lib)
    bundleChip.accessibilityIdentifier = "home.chip.bundle"
    // The bundle source chip opens the developer loop.
    bundleChip.isAccessibilityElement = true
    bundleChip.accessibilityLabel = "bundle \(ConditionsView.bundle(conditions)). Opens the developer loop"
    bundleChip.accessibilityTraits = .button
    bundleChip.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(openDevLoop)))
    let buildChip = TagLabel(ConditionsView.build(conditions), tone: .muted, filled: false)
    buildChip.accessibilityIdentifier = "home.chip.build"
    let about = makeButton("About these numbers", style: .ghost) { [weak self] in
      self?.navigationController?.pushViewController(AboutNumbersViewController(), animated: true)
    }
    about.accessibilityIdentifier = "home.about"
    about.contentHorizontalAlignment = .leading
    chips = vstack([hstack([runtimeChip, bundleChip, buildChip, UIView()]), about], spacing: Metrics.space2, alignment: .leading)

    [legend, headline, card, rows, chips].forEach(stack.addArrangedSubview)
    stack.setCustomSpacing(Metrics.space6, after: headline)  // room for the tag on the card's top edge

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

    RuntimeWatcher.shared.observe(owner: self) { [weak self] in self?.refreshRuntime() }
    SurfaceRegistry.shared.observe(owner: self) { [weak self] in self?.refreshRuntime() }
    refreshRuntime()
  }

  override func viewWillAppear(_ animated: Bool) {
    super.viewWillAppear(animated)
    refreshRuntime()
  }

  @objc private func openDevLoop() {
    navigationController?.pushViewController(DevLoopViewController(), animated: true)
  }

  private func go(_ destination: Destination) {
    tabBarController?.selectedIndex = destination.rawValue
  }

  private func refreshRuntime() {
    runtimeChip.text = RuntimeWatcher.describe(BrownfieldRuntime.shared.state)
    card.refreshBootStages()
  }

  private func toggleXRay() {
    xrayOn.toggle()
    overlay.isHidden = !xrayOn
    legend.isHidden = !xrayOn
    card.xray = xrayOn
    navigationItem.rightBarButtonItem?.isSelected = xrayOn
    // The legend and caption change the layout: settle it first so the outlines are not drawn at the old positions.
    view.layoutIfNeeded()
    overlay.show([(view: headline, owner: .native), (view: card.surfaceRegion, owner: .react("TrailCard")),
                  (view: rows, owner: .native), (view: chips, owner: .native)])
  }

  private func relayoutXRay() {
    if xrayOn { overlay.setNeedsLayout() }
  }
}

extension HomeViewController: UIScrollViewDelegate {
  func scrollViewDidScroll(_ scrollView: UIScrollView) { relayoutXRay() }
}

/// The card block of Home: the `TrailCard` surface with its tag on the block's top edge, and below it what the
/// state calls for: live, "Details" and the state row; mounting, the descriptor and the boot stages over the host;
/// failed, the host-drawn fallback with "Retry" and the line that the app carries on.
@MainActor
final class TrailCardBlock: UIView {
  private let tracker = SurfaceTracker(name: "TrailCard")
  private var host: SurfaceHostView!
  private let surfaceTag = SurfaceTagView(name: "TrailCard")
  private let tagBackground = UIView()
  private let hostContainer = UIView()
  private let mountingPanel: UIView
  private let descriptorLabel = makeLabel(font: UIFont.monospacedSystemFont(ofSize: 11, weight: .regular))
  private let bootStages = BootStagesView()
  private var liveFooter: UIView!
  private let failedLine = makeLabel("Only this surface failed. The app carries on.", font: Typography.caption, color: Palette.muted)
  private let stateRow = StateRowView()
  private let causeLabel = makeLabel(font: UIFont.monospacedSystemFont(ofSize: 12, weight: .regular), lines: 2)
  private let edge = CAShapeLayer()
  private var failing = false
  private var mountedNote: String?
  var onDetails: (() -> Void)?
  var onLayoutChange: (() -> Void)?
  /// The region the surface owns, for X-ray (the buttons and the state row under it are native).
  var surfaceRegion: UIView { hostContainer }
  var xray = false {
    didSet { backgroundColor = xray ? Palette.reactFill : .clear }
  }

  init() {
    let descriptorBox = PlateView(content: descriptorLabel, fill: Palette.paper, edge: Palette.reactDeep, padding: Metrics.space2)
    descriptorBox.layer.cornerRadius = Metrics.radiusControl
    mountingPanel = vstack([descriptorBox, bootStages], spacing: Metrics.space2)
    super.init(frame: .zero)
    accessibilityIdentifier = "home.card"
    layer.cornerRadius = Metrics.radiusPlate
    descriptorLabel.accessibilityIdentifier = "home.card.descriptor"
    descriptorBox.accessibilityLabel = "Descriptor of the surface"
    failedLine.accessibilityIdentifier = "home.card.failedLine"
    stateRow.accessibilityIdentifier = "home.card.state"
    surfaceTag.accessibilityIdentifier = "home.card.tag"
    edge.fillColor = UIColor.clear.cgColor
    edge.lineWidth = Metrics.borderPlate
    layer.addSublayer(edge)

    let fail = makeButton("Make the card fail", style: .ghost) { [weak self] in self?.makeFail() }
    fail.accessibilityIdentifier = "home.card.fail"
    let details = makeButton("Details", style: .secondary) { [weak self] in self?.onDetails?() }
    details.accessibilityIdentifier = "home.card.details"
    liveFooter = hstack([fail, UIView(), details])

    // t0 just before the host is created.
    tracker.onState = { [weak self] state in self?.stateChanged(state) }
    tracker.onSample = { [weak self] sample in self?.record(sample) }
    tracker.willCreateHost()
    let host = TrailCard.view(trailId: 1, units: .km, colorScheme: scheme)
    tracker.attach(host)
    host.accessibilityIdentifier = "home.trailCard"
    host.fallbackView = makeFallback()
    host.translatesAutoresizingMaskIntoConstraints = false
    hostContainer.addSubview(host)
    hostContainer.layer.cornerRadius = Metrics.radiusControl
    hostContainer.clipsToBounds = true
    self.host = host

    let content = vstack([hostContainer, liveFooter, failedLine, stateRow], spacing: Metrics.space2)
    content.translatesAutoresizingMaskIntoConstraints = false
    addSubview(content)
    tagBackground.backgroundColor = Palette.page
    tagBackground.layer.cornerRadius = 6
    surfaceTag.translatesAutoresizingMaskIntoConstraints = false
    tagBackground.translatesAutoresizingMaskIntoConstraints = false
    addSubview(tagBackground)
    tagBackground.addSubview(surfaceTag)
    let hug = heightAnchor.constraint(equalToConstant: 168)
    hug.priority = .defaultLow  // a definite height in the scroll stack; the content may need more
    let hostHeight = hostContainer.heightAnchor.constraint(equalToConstant: 104)
    hostHeight.priority = .defaultHigh  // the mounting panel may need a little more
    NSLayoutConstraint.activate([
      heightAnchor.constraint(greaterThanOrEqualToConstant: 168),
      hug,
      content.topAnchor.constraint(equalTo: topAnchor, constant: 18),
      content.bottomAnchor.constraint(lessThanOrEqualTo: bottomAnchor, constant: -Metrics.space2),
      content.leadingAnchor.constraint(equalTo: leadingAnchor, constant: Metrics.space2),
      content.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -Metrics.space2),
      hostHeight,
      hostContainer.heightAnchor.constraint(greaterThanOrEqualToConstant: 104),
      host.topAnchor.constraint(equalTo: hostContainer.topAnchor),
      host.bottomAnchor.constraint(equalTo: hostContainer.bottomAnchor),
      host.leadingAnchor.constraint(equalTo: hostContainer.leadingAnchor),
      host.trailingAnchor.constraint(equalTo: hostContainer.trailingAnchor),
      tagBackground.centerYAnchor.constraint(equalTo: topAnchor),
      tagBackground.leadingAnchor.constraint(equalTo: leadingAnchor, constant: Metrics.space3),
      tagBackground.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -4),
      surfaceTag.topAnchor.constraint(equalTo: tagBackground.topAnchor),
      surfaceTag.bottomAnchor.constraint(equalTo: tagBackground.bottomAnchor),
      surfaceTag.leadingAnchor.constraint(equalTo: tagBackground.leadingAnchor, constant: 4),
      surfaceTag.trailingAnchor.constraint(equalTo: tagBackground.trailingAnchor, constant: -4),
    ])
    stateChanged(host.state)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  private var scheme: TrailCard.ColorScheme { traitCollection.isDark ? .dark : .light }

  /// `fail` is sent only while failing, so the descriptor shows the props the card really has.
  private func props() -> SurfaceProps {
    TrailCard.props(trailId: 1, units: .km, fail: failing ? true : nil, colorScheme: scheme)
  }

  private func makeFail() {
    failing = true
    try? host.updateProps(props())
  }

  private func retry() {
    failing = false
    try? host.updateProps(props())  // a failed surface keeps valid props for its next retry()
    host.retry()
  }

  /// A cold sample goes to the on-disk log with its conditions; its total is shown as "mounted in".
  private func record(_ sample: ShowTime.Sample) {
    if sample.kind == .cold {
      ColdSampleStore.append(ShowTime.ColdSample(sample: sample, conditions: ConditionsProbe.current()))
    }
    mountedNote = "mounted in \(Format.mountTime(sample.totalMs))"
    stateChanged(tracker.state)
  }

  private var isMounting: Bool {
    switch tracker.state {
    case .described, .mounting: true
    default: false
    }
  }

  private func stateChanged(_ state: SurfaceState) {
    let live: Bool = if case .live = state { true } else { false }
    let failed: Bool = if case .failed = state { true } else { false }
    surfaceTag.show(state, note: live ? mountedNote : nil, measured: true)
    stateRow.show(state)
    liveFooter.isHidden = !live
    failedLine.isHidden = !failed
    if case .failed(let failure) = state { causeLabel.text = SurfaceSlotView.cause(failure) }
    if isMounting {
      descriptorLabel.text = Self.describe(host.descriptor)
      if mountingPanel.superview == nil {
        mountingPanel.translatesAutoresizingMaskIntoConstraints = false
        hostContainer.addSubview(mountingPanel)
        hostContainer.backgroundColor = Palette.page
        NSLayoutConstraint.activate([
          mountingPanel.topAnchor.constraint(equalTo: hostContainer.topAnchor),
          mountingPanel.bottomAnchor.constraint(lessThanOrEqualTo: hostContainer.bottomAnchor),
          mountingPanel.leadingAnchor.constraint(equalTo: hostContainer.leadingAnchor),
          mountingPanel.trailingAnchor.constraint(equalTo: hostContainer.trailingAnchor),
        ])
      }
    } else if mountingPanel.superview != nil {
      mountingPanel.removeFromSuperview()
      hostContainer.backgroundColor = .clear
    }
    refreshBootStages()
    setNeedsLayout()
    onLayoutChange?()
  }

  /// Boot stages the runtime is past, from its reported state, plus `mount` once this host is live.
  func refreshBootStages() {
    var done = RuntimeWatcher.bootStagesDone(BrownfieldRuntime.shared.state)
    if case .live = tracker.state { done = 4 }
    bootStages.show(done: done)
  }

  /// The descriptor as JSON-like text, from the host's real name and props: { "name": "TrailCard", "props": { … } }.
  static func describe(_ descriptor: SurfaceDescriptor) -> String {
    let props = descriptor.props.keys.sorted().map { "\"\($0)\": \(text(descriptor.props[$0] ?? .null))" }
    return "{ \"name\": \"\(descriptor.name)\",\n  \"props\": { \(props.joined(separator: ", ")) }\n}"
  }

  private static func text(_ value: SurfaceValue) -> String {
    switch value {
    case .null: "null"
    case .bool(let flag): flag ? "true" : "false"
    case .number(let number): number == number.rounded() && abs(number) < 1e15 ? String(Int64(number)) : String(number)
    case .string(let string): "\"\(string)\""
    case .array(let items): "[" + items.map(text).joined(separator: ", ") + "]"
    case .object(let fields): "{ " + fields.keys.sorted().map { "\"\($0)\": \(text(fields[$0] ?? .null))" }.joined(separator: ", ") + " }"
    }
  }

  /// The host-drawn fallback while the card is failed: "TrailCard failed", the cause, "Retry".
  private func makeFallback() -> UIView {
    let title = makeLabel("TrailCard failed", font: Typography.heading, color: Palette.riskDeep, lines: 1)
    causeLabel.accessibilityIdentifier = "home.card.cause"
    let retry = makeButton("Retry", style: .secondary) { [weak self] in self?.retry() }
    retry.accessibilityIdentifier = "home.card.retry"
    retry.setContentCompressionResistancePriority(.required, for: .horizontal)
    let texts = vstack([title, causeLabel], spacing: 2)
    let row = hstack([texts, retry], spacing: Metrics.space3)
    let plate = PlateView(content: row, fill: Palette.riskFill, edge: Palette.risk, padding: Metrics.space3)
    plate.accessibilityIdentifier = "home.card.fallback"
    let holder = UIView()
    holder.backgroundColor = Palette.page
    plate.translatesAutoresizingMaskIntoConstraints = false
    holder.addSubview(plate)
    NSLayoutConstraint.activate([
      plate.leadingAnchor.constraint(equalTo: holder.leadingAnchor),
      plate.trailingAnchor.constraint(equalTo: holder.trailingAnchor),
      plate.centerYAnchor.constraint(equalTo: holder.centerYAnchor),
    ])
    return holder
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let inset = Metrics.borderPlate / 2
    edge.frame = bounds
    edge.path = UIBezierPath(roundedRect: bounds.insetBy(dx: inset, dy: inset), cornerRadius: Metrics.radiusPlate).cgPath
    let failed: Bool = if case .failed = tracker.state { true } else { false }
    edge.strokeColor = (failed ? Palette.risk : Palette.reactDeep).resolvedColor(with: traitCollection).cgColor
    edge.lineDashPattern = isMounting ? [6, 4] : nil
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    setNeedsLayout()
    // An open surface does not follow a light/dark switch on iOS, so the host passes the appearance.
    guard traitCollection.userInterfaceStyle != previousTraitCollection?.userInterfaceStyle else { return }
    try? host.updateProps(props())
  }
}

/// The four boot stages (`BootStage`) with a done mark as each is reported: createHermes, prepareBytecode, evaluate,
/// mount. Two columns, mono.
@MainActor
final class BootStagesView: UIStackView {
  private static let names = RuntimeWatcher.bootStages.map(\.rawValue) + [BootStage.mount.rawValue]
  private var marks: [(dot: UIView, label: UILabel, check: UIImageView)] = []

  init() {
    super.init(frame: .zero)
    axis = .vertical
    spacing = 4
    accessibilityIdentifier = "home.card.bootStages"
    var cells: [UIView] = []
    for name in Self.names {
      let dot = UIView()
      dot.layer.cornerRadius = 5
      dot.layer.borderWidth = 1.5
      dot.widthAnchor.constraint(equalToConstant: 10).isActive = true
      dot.heightAnchor.constraint(equalToConstant: 10).isActive = true
      let label = makeLabel(name, font: Typography.micro, lines: 1)
      let check = UIImageView(image: UIImage(systemName: "checkmark"))
      check.tintColor = Palette.rtDeep
      check.preferredSymbolConfiguration = UIImage.SymbolConfiguration(pointSize: 10, weight: .bold)
      check.accessibilityLabel = "done"
      marks.append((dot, label, check))
      let cell = hstack([dot, label, check, UIView()], spacing: 6)
      cell.accessibilityIdentifier = "home.card.bootStage.\(name)"
      cells.append(cell)
    }
    for index in stride(from: 0, to: cells.count, by: 2) {
      let row = hstack([cells[index], cells[index + 1]], spacing: Metrics.space3, alignment: .center)
      row.distribution = .fillEqually
      addArrangedSubview(row)
    }
    show(done: 0)
  }

  @available(*, unavailable)
  required init(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func show(done: Int) {
    for (index, mark) in marks.enumerated() {
      let isDone = index < done
      mark.dot.backgroundColor = isDone ? Palette.rt : .clear
      mark.dot.layer.borderColor = Palette.rtDeep.resolvedColor(with: traitCollection).cgColor
      mark.label.textColor = isDone ? Palette.ink : Palette.muted
      mark.check.isHidden = !isDone
      marks[index].label.superview?.accessibilityValue = isDone ? "done" : "pending"
    }
    accessibilityValue = "\(done) of \(marks.count)"
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    for mark in marks { mark.dot.layer.borderColor = Palette.rtDeep.resolvedColor(with: traitCollection).cgColor }
  }
}
