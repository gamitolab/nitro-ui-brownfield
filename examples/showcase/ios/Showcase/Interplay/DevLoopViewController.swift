import ShowcaseInstruments
import ShowcaseUI
import UIKit

/// Developer loop. The screen shows only what the app knows (the library reports no live
/// dev-server connection): the bundle source this build uses, its build configuration, and the last reload it timed.
/// "Reload" calls the documented `BrownfieldRuntime.restart()` and times it to the next `live` of the `TrailCard`
/// below. The Units control is native state: it keeps its value through a reload. How an edit arrives without a
/// rebuild is written as instructions, with the commands from the docs, never as live state.
///
/// States: embedded (this build), reloading, updated (after a reload). A failed load after a reload shows the host's
/// fallback with its cause, from the slot. dev-server and unreachable-dev-server are not observable in this build: the
/// app links the release variant, which loads only its embedded bundle (see `ConditionsProbe.bundleSource`).
final class DevLoopViewController: StackScreen {
  private var slot: SurfaceSlotView!
  private var units = TrailCard.Units.km
  private var reloadButton: UIButton!
  private let lastReload = makeLabel("None in this session", font: UIFont.monospacedSystemFont(ofSize: 13, weight: .medium))
  private let cardTiming = makeLabel(font: UIFont.monospacedSystemFont(ofSize: 12, weight: .regular), color: Palette.muted)
  private let untouched = makeLabel("Native state is untouched.", font: Typography.caption, color: Palette.hostDeep)
  private let state = makeLabel(font: UIFont.monospacedSystemFont(ofSize: 11, weight: .regular), color: Palette.muted, lines: 1)
  /// Set when Reload is tapped: the restart's start on the monotonic clock, and whether the surface left `live` yet.
  private var reload: (startNs: UInt64, remounting: Bool)?
  private var timeout: Task<Void, Never>?

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Developer loop"
    navigationItem.largeTitleDisplayMode = .never
    view.accessibilityIdentifier = "screen.devLoop"

    stack.addArrangedSubview(makeSourcePanel())
    let conditions = ConditionsView(ConditionsProbe.current(), style: .line)
    conditions.accessibilityIdentifier = "devLoop.conditions"
    stack.addArrangedSubview(conditions)

    let control = UISegmentedControl(items: TrailCard.Units.allCases.map(\.rawValue))
    control.selectedSegmentIndex = 0
    control.selectedSegmentTintColor = Palette.hostFill
    control.accessibilityIdentifier = "devLoop.units"
    control.addAction(UIAction { [weak self, weak control] _ in
      guard let self, let control else { return }
      units = TrailCard.Units.allCases[control.selectedSegmentIndex]
      slot.update(props())
    }, for: .valueChanged)
    let unitsRow = hstack([makeLabel("Units", font: Typography.callout, lines: 1), UIView(), control])
    untouched.accessibilityIdentifier = "devLoop.untouched"
    untouched.isHidden = true
    stack.addArrangedSubview(vstack([unitsRow, untouched], spacing: 4))

    slot = SurfaceSlotView(
      name: "TrailCard", height: 104,
      make: { [unowned self] in TrailCard.view(trailId: 1, units: units, colorScheme: scheme) },
      props: { [unowned self] in props() })
    slot.onState = { [weak self] state in
      self?.surfaceChanged(state)
      self?.refreshReload()
    }
    cardTiming.accessibilityIdentifier = "devLoop.card.timing"
    cardTiming.isHidden = true
    stack.addArrangedSubview(vstack([slot, cardTiming], spacing: 4))

    stack.addArrangedSubview(makeInstructions())
    let upcoming = UpcomingView(heading: "Connection state",
                                text: "Not in the library today. This screen shows the bundle source and the last reload only.")
    upcoming.accessibilityIdentifier = "devLoop.upcoming"
    stack.addArrangedSubview(upcoming)

    state.accessibilityIdentifier = "devLoop.state"
    stack.addArrangedSubview(state)
    // A run that mounts and closes hosts must not be remounted by a restart.
    SoloRunStore.shared.changed.observe(owner: self) { [weak self] in self?.refreshReload() }
    CycleStore.shared.changed.observe(owner: self) { [weak self] in self?.refreshReload() }
    WarmSampleStore.shared.changed.observe(owner: self) { [weak self] in self?.refreshReload() }
    refreshReload()
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    guard isMovingFromParent else { return }
    timeout?.cancel()
    timeout = nil
    reload = nil
    if slot.host != nil { slot.close() }
  }

  private var scheme: TrailCard.ColorScheme { traitCollection.isDark ? .dark : .light }

  private func props() -> SurfaceProps { TrailCard.props(trailId: 1, units: units, colorScheme: scheme) }

  /// embedded, reloading, updated or failed: written in `devLoop.state` for the device pass.
  private var stateName: String {
    if reload != nil { return "reloading" }
    if case .failed = slot.state { return "failed" }
    return cardTiming.isHidden ? "embedded" : "updated"
  }

  // MARK: - Panels

  /// As designed: the configured source, the build configuration, the last reload and "Reload".
  private func makeSourcePanel() -> UIView {
    let conditions = ConditionsProbe.current()
    let source = TagLabel(ConditionsView.bundle(conditions), tone: .host)
    source.accessibilityIdentifier = "devLoop.source"
    let heading = hstack([makeLabel("Bundle source", font: Typography.heading, lines: 1), source, UIView()], spacing: Metrics.space2)
    let text = makeLabel(
      "This build reads the bundle packaged in the app, so an edit cannot reach it. Reload boots the runtime again from "
        + "the same bundle.", font: Typography.callout)
    text.accessibilityIdentifier = "devLoop.sourceText"
    func row(_ name: String, _ value: UIView) -> UIView {
      vstack([makeLabel(name, font: Typography.caption, color: Palette.muted, lines: 1), value], spacing: 2)
    }
    let build = makeLabel(ConditionsView.build(conditions), font: UIFont.monospacedSystemFont(ofSize: 13, weight: .medium), lines: 1)
    build.accessibilityIdentifier = "devLoop.build"
    lastReload.accessibilityIdentifier = "devLoop.lastReload"
    let button = makeButton("Reload", style: .primary, wide: true) { [weak self] in self?.startReload() }
    button.setImage(UIImage(systemName: "arrow.clockwise"), for: .normal)
    button.accessibilityIdentifier = "devLoop.reload"
    reloadButton = button
    let body = vstack([heading, text, hstack([row("Build configuration", build), row("Last reload", lastReload)], spacing: Metrics.space6,
                                            alignment: .top), button], spacing: Metrics.space3)
    let plate = PlateView(content: body, fill: Palette.hostFill, edge: Palette.host, padding: Metrics.space3)
    plate.accessibilityIdentifier = "devLoop.bundleSource"
    return plate
  }

  /// The design steps as instructions: what to run and what happens, not a state of this app.
  private func makeInstructions() -> UIView {
    let steps = [
      ("1", "In the React project, run", "bun run nuib dev ios"),
      ("2", "Edit a surface and save the file.", nil),
      ("3", "The change appears in the running app without a rebuild. Press q to stop; the app points at its published dependency again.", nil),
    ].map { number, text, command -> UIView in
      let index = makeLabel(number, font: UIFont.monospacedSystemFont(ofSize: 13, weight: .medium), color: Palette.muted, lines: 1)
      index.widthAnchor.constraint(equalToConstant: 16).isActive = true
      var lines: [UIView] = [makeLabel(text, font: Typography.callout)]
      if let command {
        let code = makeLabel(command, font: UIFont.monospacedSystemFont(ofSize: 13, weight: .medium), color: Palette.hostDeep, lines: 1)
        code.accessibilityIdentifier = "devLoop.command"
        lines.append(code)
      }
      return hstack([index, vstack(lines, spacing: 2)], spacing: Metrics.space2, alignment: .top)
    }
    let note = makeLabel("Instructions from the docs (Run and develop), not live state: the app cannot see a dev server.",
                         font: Typography.caption, color: Palette.muted)
    let sheet = SoloRunViewController.sheet(tab: "how an edit arrives", title: nil, body: [vstack(steps, spacing: Metrics.space2), note])
    sheet.accessibilityIdentifier = "devLoop.instructions"
    return sheet
  }

  // MARK: - Reload

  private var isBusy: Bool {
    SoloRunStore.shared.progress != nil || CycleStore.shared.isRunning || WarmSampleStore.shared.recording != nil
  }

  private func refreshReload() {
    guard let reloadButton else { return }
    reloadButton.isEnabled = reload == nil && !isBusy
    reloadButton.configuration?.title = reload == nil ? "Reload" : "Reloading"
    reloadButton.configuration?.showsActivityIndicator = reload != nil
    state.text = "state · \(stateName)"
    state.accessibilityValue = stateName
  }

  /// `restart()` destroys the runtime and boots it again; live hosts go back to described, mount again from their
  /// descriptors and come back `live` (docs: Native API, `restart()`). Every live surface of the app remounts.
  private func startReload() {
    guard reload == nil, !isBusy else { return }
    reload = (MonotonicClock.nowNs(), false)
    refreshReload()
    timeout = Task { @MainActor [weak self] in
      try? await Task.sleep(for: .seconds(15))
      guard let self, !Task.isCancelled, reload != nil else { return }
      reload = nil
      lastReload.text = "Did not reach live within 15 s"
      refreshReload()
    }
    BrownfieldRuntime.shared.restart()
  }

  private func surfaceChanged(_ state: SurfaceState) {
    guard var current = reload else { return }
    switch state {
    case .live where current.remounting:
      let ms = Double(MonotonicClock.nowNs() - current.startNs) / 1_000_000
      finishReload()
      let time = Self.time.string(from: Date())
      lastReload.text = "\(time) · reloaded in \(Format.oneDecimal(ms)) ms"
      cardTiming.text = "updated \(time) · no rebuild"
      cardTiming.isHidden = false
      untouched.isHidden = false
      // The units the native control holds now, in case the descriptor carried older props.
      slot.update(props())
    case .live:
      break
    case .failed:
      // The slot draws the host's fallback with the cause; Last reload keeps the last successful one.
      finishReload()
    default:
      current.remounting = true
      reload = current
    }
  }

  private func finishReload() {
    reload = nil
    timeout?.cancel()
    timeout = nil
    refreshReload()
  }

  private static let time: DateFormatter = {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.dateFormat = "HH:mm:ss"
    return formatter
  }()
}

/// Typed contract (upcoming): a preview. Nothing runs here, no data, no calls. React driving native has no
/// public channel today.
final class ContractPreviewViewController: StackScreen {
  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Typed contract"
    navigationItem.largeTitleDisplayMode = .never
    view.accessibilityIdentifier = "screen.contract"
    let intro = makeLabel("A typed channel between the native app and React is coming as nitro-ui-brownfield-contract.",
                          font: Typography.body)
    intro.accessibilityIdentifier = "contract.intro"
    stack.addArrangedSubview(intro)
    let blocks = [
      ("reactCallsNative", "React calls native", "Needs the typed contract. Not in this release."),
      ("nativeCallsReact", "Native calls React", "Today this is updateProps only. The typed form is not built."),
      ("sharedValues", "Values both sides can read", "A value native and React can both read. Not in this release."),
    ]
    for (key, heading, text) in blocks {
      let block = UpcomingView(heading: heading, text: text)
      block.accessibilityIdentifier = "contract.\(key)"
      stack.addArrangedSubview(block)
    }
    let names = makeLabel("useContract · consume · useValue · useProvide · provide",
                          font: UIFont.monospacedSystemFont(ofSize: 13, weight: .medium), color: Palette.muted)
    names.accessibilityIdentifier = "contract.apiNames"
    stack.addArrangedSubview(vstack([makeLabel("API names only", font: Typography.caption, color: Palette.muted), names], spacing: 2))
    let nothing = makeLabel("Nothing on this screen works yet.", font: Typography.callout, color: Palette.muted)
    nothing.accessibilityIdentifier = "contract.nothingWorks"
    stack.addArrangedSubview(nothing)
  }
}

/// `P-upcoming`: a dashed sheet with the "Upcoming" tab, for what the library does not do yet. Never a light or a
/// pill.
@MainActor
final class UpcomingView: UIView {
  /// `link` opens the screen that says more (the block on native drives React opens the contract preview).
  init(heading: String, text: String, link: (title: String, identifier: String, open: @MainActor () -> Void)? = nil) {
    super.init(frame: .zero)
    let plate = DashedPlateView()
    var views: [UIView] = [makeLabel(heading, font: Typography.heading), makeLabel(text, font: Typography.callout, color: Palette.muted)]
    if let link {
      let button = makeButton(link.title, style: .ghost, action: link.open)
      button.accessibilityIdentifier = link.identifier
      views.append(hstack([button, UIView()]))
    }
    let body = vstack(views, spacing: 4)
    body.translatesAutoresizingMaskIntoConstraints = false
    plate.addSubview(body)
    NSLayoutConstraint.activate([
      body.topAnchor.constraint(equalTo: plate.topAnchor, constant: Metrics.space3),
      body.bottomAnchor.constraint(equalTo: plate.bottomAnchor, constant: -Metrics.space3),
      body.leadingAnchor.constraint(equalTo: plate.leadingAnchor, constant: Metrics.space3),
      body.trailingAnchor.constraint(equalTo: plate.trailingAnchor, constant: -Metrics.space3),
    ])
    let tag = TagLabel("Upcoming", tone: .muted, filled: false)
    let column = vstack([hstack([tag, UIView()]), plate], spacing: 4)
    column.translatesAutoresizingMaskIntoConstraints = false
    addSubview(column)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: topAnchor),
      column.bottomAnchor.constraint(equalTo: bottomAnchor),
      column.leadingAnchor.constraint(equalTo: leadingAnchor),
      column.trailingAnchor.constraint(equalTo: trailingAnchor),
    ])
    accessibilityValue = "upcoming"
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }
}

/// A plate with a dashed edge in the line colour.
@MainActor
final class DashedPlateView: UIView {
  private let border = CAShapeLayer()

  override init(frame: CGRect) {
    super.init(frame: frame)
    border.fillColor = UIColor.clear.cgColor
    border.lineWidth = Metrics.borderPlate
    border.lineDashPattern = [6, 4]
    layer.addSublayer(border)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override func layoutSubviews() {
    super.layoutSubviews()
    border.frame = bounds
    border.path = UIBezierPath(roundedRect: bounds.insetBy(dx: 0.75, dy: 0.75), cornerRadius: Metrics.radiusPlate).cgPath
    border.strokeColor = Palette.line.resolvedColor(with: traitCollection).cgColor
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    setNeedsLayout()
  }
}
