import QuartzCore
import ShowcaseInstruments
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// Solo run: one list on screen at a time, the same scripted scroll, three runs per side, alternating native,
/// Nitro UI, native, … States: ready, measuring, result (stamped when not representative) and
/// discarded.
///
/// A run mounts its list full width with the settings in force (full-size cells): the native list, or a `TrailList`
/// host created for the run and closed after it. Once the list is ready (Nitro UI: `live` and the lookup of its scroll
/// view) the run waits 1,000 ms idle, then records the whole run length with `FrameRecorder` (memory at its start and
/// end) while a display link sets the list's content offset once per tick from `ScriptedScroll`. When the lookup
/// fails, the Nitro UI runs are scrolled by hand and flagged manual. Leaving the foreground, a system alert, a thermal
/// state change or a touch on a scripted list discards the run; "Stop" discards it and returns to ready.
final class SoloRunViewController: UIViewController {
  typealias Side = SoloRunStore.Side

  /// Native, Nitro UI, native, …: warm-up and heat fall on both sides.
  static let plan: [Side] = [.native, .react, .native, .react, .native, .react]
  static let idleMs = 1_000

  enum DiscardReason {
    case background, alert, thermal, touched, mountFailed

    func sentence(run: Int) -> String {
      switch self {
      case .background: "The app left the foreground during run \(run)."
      case .alert: "A system alert appeared during run \(run)."
      case .thermal: "The thermal state changed during run \(run)."
      case .touched: "The list was touched during run \(run)."
      case .mountFailed: "TrailList failed to mount for run \(run)."
      }
    }
  }

  /// The run in progress: its list, what it records, and where it is.
  @MainActor private final class ActiveRun {
    enum Stage { case mounting, idle, recording }
    let index: Int
    let side: Side
    let list: UIView
    var stage = Stage.mounting
    var scrollView: UIScrollView?
    var manual = false
    var conditions: RunConditions?
    var memoryStart: UInt64?
    var startTimestamp: CFTimeInterval?
    var lastProgressS = -1.0
    var elapsedS = 0.0
    var offset: CGFloat = 0

    init(index: Int, side: Side, list: UIView) {
      self.index = index
      self.side = side
      self.list = list
    }
  }

  private var settings = CompareSettings.current
  private var finished: [SoloRunStore.Run] = []
  private var active: ActiveRun?
  private var lastDiscard: (reason: DiscardReason, index: Int, side: Side)?
  private let recorder = FrameRecorder()
  private var driver: CADisplayLink?
  private var progress: RunProgressView?
  private let listContainer = UIView()
  private let touchSpy = TouchSpy()
  nonisolated(unsafe) private var observers: [NSObjectProtocol] = []
  /// The last discard came from resigning active; a move to the background while inactive renames its reason.
  private var discardedOnResign = false

  init() {
    super.init(nibName: nil, bundle: nil)
    navigationItem.largeTitleDisplayMode = .never
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Solo run"
    view.backgroundColor = Palette.page
    view.accessibilityIdentifier = "screen.soloRun"
    listContainer.accessibilityIdentifier = "solo.list"
    listContainer.clipsToBounds = true
    touchSpy.cancelsTouchesInView = false
    touchSpy.delaysTouchesBegan = false
    touchSpy.delaysTouchesEnded = false
    touchSpy.isEnabled = false
    touchSpy.onTouch = { [weak self] in self?.discard(.touched) }
    listContainer.addGestureRecognizer(touchSpy)
    observeDiscardEvents()
    showReady()
  }

  override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    // Leaving the screen mid-run is a Stop: nothing of the run is kept.
    if isMovingFromParent || navigationController?.isBeingDismissed == true { tearDownRun() }
  }

  deinit {
    observers.forEach(NotificationCenter.default.removeObserver)
  }

  // MARK: - Ready

  private func showReady() {
    settings = CompareSettings.current
    let intro = makeLabel("One list on screen at a time, the same scripted scroll, three runs per side, alternating.",
                          font: Typography.callout)
    intro.accessibilityIdentifier = "solo.ready.intro"
    let planRows = Self.plan.enumerated().map { index, side -> UIView in
      let run = makeLabel("Run \(index + 1)", font: UIFont.monospacedSystemFont(ofSize: 13, weight: .medium), lines: 1)
      run.widthAnchor.constraint(equalToConstant: 48).isActive = true
      let length = makeLabel("\(RunProgressView.seconds(settings.runLengthS)) s",
                             font: UIFont.monospacedSystemFont(ofSize: 13, weight: .regular), color: Palette.muted, lines: 1)
      let row = hstack([run, Self.sideTag(side), UIView(), length], spacing: Metrics.space3)
      row.heightAnchor.constraint(equalToConstant: 36).isActive = true
      row.accessibilityIdentifier = "solo.plan.\(index + 1)"
      return row
    }
    let plan = Self.sheet(tab: "plan · 6 runs", title: nil, body: [vstack(planRows, spacing: 0)])
    plan.accessibilityIdentifier = "solo.plan"
    let settingsLine = makeLabel(Self.settingsText(settings), font: UIFont.monospacedSystemFont(ofSize: 13, weight: .medium))
    settingsLine.accessibilityIdentifier = "solo.settings"
    let inForce = vstack([makeLabel("Settings in force", font: Typography.caption, color: Palette.muted), settingsLine], spacing: 2)
    let conditions = ConditionsView(currentConditions(), style: .detail)
    conditions.accessibilityIdentifier = "solo.conditions"
    let start = makeButton("Start", style: .primary, wide: true) { [weak self] in self?.startSeries() }
    start.setImage(UIImage(systemName: "play.fill"), for: .normal)
    start.accessibilityIdentifier = "solo.start"
    show(scrolling: [intro, plan, inForce, conditions], bottom: start, identifier: "solo.ready")
  }

  static func settingsText(_ settings: CompareSettings) -> String {
    "Items \(CompareSettings.itemsText(settings.items)) · \(settings.cell == .image ? "Image" : "Text") cells · "
      + "\(settings.speed == .fast ? "Fast" : "Slow") · \(RunProgressView.seconds(settings.runLengthS)) s"
  }

  private func currentConditions() -> RunConditions {
    ConditionsProbe.current(itemCount: settings.items, cellType: settings.cell.rawValue, runLengthS: settings.runLengthS)
  }

  // MARK: - Measuring

  private func startSeries() {
    settings = CompareSettings.current
    finished = []
    lastDiscard = nil
    let progress = RunProgressView { [weak self] in self?.stop() }
    // Read on demand by the device pass: the run, its stage, scripted or manual, the clock and the offset set.
    progress.probe = { [weak self] in self?.probe() ?? "" }
    replaceContent { root in
      progress.translatesAutoresizingMaskIntoConstraints = false
      listContainer.translatesAutoresizingMaskIntoConstraints = false
      root.addSubview(progress)
      root.addSubview(listContainer)
      NSLayoutConstraint.activate([
        progress.topAnchor.constraint(equalTo: root.safeAreaLayoutGuide.topAnchor),
        progress.leadingAnchor.constraint(equalTo: root.leadingAnchor),
        progress.trailingAnchor.constraint(equalTo: root.trailingAnchor),
        listContainer.topAnchor.constraint(equalTo: progress.bottomAnchor),
        listContainer.leadingAnchor.constraint(equalTo: root.safeAreaLayoutGuide.leadingAnchor),
        listContainer.trailingAnchor.constraint(equalTo: root.safeAreaLayoutGuide.trailingAnchor),
        listContainer.bottomAnchor.constraint(equalTo: root.safeAreaLayoutGuide.bottomAnchor),
      ])
    }
    self.progress = progress
    begin(run: 0)
  }

  private func probe() -> String {
    guard let run = active else { return "no run" }
    var parts = ["run \(run.index + 1)", run.side.rawValue, "\(run.stage)"]
    if run.stage != .mounting {
      parts.append(run.manual ? "manual" : "scripted")
      if let list = run.scrollView { parts.append("class \(String(describing: type(of: list)))") }
    }
    if run.stage == .recording {
      parts.append("elapsed \(Format.oneDecimal(run.elapsedS)) s")
      parts.append("offset \(Format.oneDecimal(Double(run.offset)))")
      if let list = run.scrollView { parts.append("position \(Format.oneDecimal(Double(list.contentPosition)))") }
    }
    return parts.joined(separator: " · ")
  }

  /// Mounts the list of run `index` and waits until it is ready.
  private func begin(run index: Int) {
    let side = Self.plan[index]
    let list: UIView
    switch side {
    case .native:
      let column = NativeListColumn(size: .full)
      column.apply(settings)
      list = column
    case .react:
      // A new host for this run, with the settings in force (CompareSettings.current) and full-size cells.
      list = SurfaceListColumn(size: .full)
    }
    let run = ActiveRun(index: index, side: side, list: list)
    active = run
    list.translatesAutoresizingMaskIntoConstraints = false
    listContainer.addSubview(list)
    NSLayoutConstraint.activate([
      list.topAnchor.constraint(equalTo: listContainer.topAnchor),
      list.bottomAnchor.constraint(equalTo: listContainer.bottomAnchor),
      list.leadingAnchor.constraint(equalTo: listContainer.leadingAnchor),
      list.trailingAnchor.constraint(equalTo: listContainer.trailingAnchor),
    ])
    progress?.show(run: index + 1, side: side, lengthS: settings.runLengthS, manual: false, unsupportedLookup: false)
    SoloRunStore.shared.report(SoloRunStore.Progress(run: index + 1, of: Self.plan.count, side: side))

    switch list {
    case let column as NativeListColumn:
      view.layoutIfNeeded()
      run.scrollView = column.collectionView
      listReady(run)
    case let column as SurfaceListColumn:
      column.onChange = { [weak self, weak column] in
        guard let self, let column, self.active === run, run.stage == .mounting else { return }
        switch column.slot.state {
        case .failed: self.discard(.mountFailed)
        case .live where column.lookup.outcome != .waiting:
          run.scrollView = column.lookup.scrollView
          run.manual = run.scrollView == nil
          self.listReady(run)
        default: break
        }
      }
    default: break
    }
  }

  /// The list is on screen: 1,000 ms idle, then the recording.
  private func listReady(_ run: ActiveRun) {
    run.stage = .idle
    progress?.show(run: run.index + 1, side: run.side, lengthS: settings.runLengthS, manual: run.manual,
                   unsupportedLookup: run.side == .react && !run.manual)
    touchSpy.isEnabled = !run.manual
    Task { @MainActor [weak self] in
      try? await Task.sleep(for: .milliseconds(Self.idleMs))
      guard let self, self.active === run, run.stage == .idle else { return }
      self.startRecording(run)
    }
  }

  private func startRecording(_ run: ActiveRun) {
    run.stage = .recording
    run.conditions = currentConditions()
    run.memoryStart = MemorySampler.footprintBytes()
    recorder.stop()
    recorder.reset()
    recorder.start()
    let driver = CADisplayLink(target: self, selector: #selector(tick(_:)))
    let maximum = Float(UIScreen.main.maximumFramesPerSecond)
    driver.preferredFrameRateRange = CAFrameRateRange(minimum: min(30, maximum), maximum: maximum, preferred: maximum)
    driver.add(to: .main, forMode: .common)
    self.driver = driver
  }

  /// Once per display-link tick: the elapsed time on the link's clock, the scripted offset, the progress at 2 Hz and
  /// the end of the run. Nothing is formatted or allocated here except the progress text twice a second.
  @objc private func tick(_ link: CADisplayLink) {
    guard let run = active, run.stage == .recording else { return }
    let start = run.startTimestamp ?? link.targetTimestamp
    run.startTimestamp = start
    let elapsed = link.targetTimestamp - start
    run.elapsedS = elapsed
    if !run.manual, let list = run.scrollView {
      let velocity = settings.speed == .fast ? ScriptedScroll.fastPointsPerSecond : ScriptedScroll.slowPointsPerSecond
      run.offset = CGFloat(ScriptedScroll.offset(elapsedMs: elapsed * 1_000, velocityPerS: velocity, range: Double(list.contentRange)))
      list.setContentPosition(run.offset)
    }
    if elapsed - run.lastProgressS >= 0.5 {
      run.lastProgressS = elapsed
      progress?.progress(elapsedS: elapsed, lengthS: settings.runLengthS)
    }
    if elapsed >= settings.runLengthS { finishRun(run) }
  }

  private func finishRun(_ run: ActiveRun) {
    driver?.invalidate()
    driver = nil
    recorder.stop()
    let memoryEnd = MemorySampler.footprintBytes()
    let recorded = recorder.snapshot()
    recorder.reset()
    finished.append(SoloRunStore.Run(
      index: run.index + 1, side: run.side,
      frames: RecordedFrames(timestampsMs: recorded.timestampsMs, periodsMs: recorded.periodsMs),
      memoryStartBytes: run.memoryStart, memoryEndBytes: memoryEnd,
      conditions: run.conditions ?? currentConditions(), settings: settings, manual: run.manual))
    removeList(run)
    active = nil
    if run.index + 1 < Self.plan.count {
      begin(run: run.index + 1)
    } else {
      SoloRunStore.shared.keep(finished)
      showResult()
    }
  }

  /// Stops the display links, closes a Nitro UI host and removes the list. Safe to call with no run.
  private func tearDownRun() {
    driver?.invalidate()
    driver = nil
    recorder.stop()
    recorder.reset()
    touchSpy.isEnabled = false
    if let run = active { removeList(run) }
    active = nil
    SoloRunStore.shared.report(nil)
  }

  private func removeList(_ run: ActiveRun) {
    touchSpy.isEnabled = false
    if let column = run.list as? SurfaceListColumn {
      column.onChange = nil
      column.close()
    }
    run.list.removeFromSuperview()
  }

  private func stop() {
    tearDownRun()
    finished = []
    showReady()
  }

  // MARK: - Discarded

  private func observeDiscardEvents() {
    let center = NotificationCenter.default
    observers = [
      center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.discard(.alert) }
      },
      center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.enteredBackground() }
      },
      center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.discardedOnResign = false }
      },
      // Posted on any thread; the main queue brings it to the main thread.
      center.addObserver(forName: ProcessInfo.thermalStateDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.discard(.thermal) }
      },
    ]
  }

  /// Resigning active comes first (an alert, Control Center, the app switcher); going to the background then names
  /// the real reason.
  private func enteredBackground() {
    guard discardedOnResign, let last = lastDiscard else { return discard(.background) }
    discardedOnResign = false
    lastDiscard = (.background, last.index, last.side)
    showDiscarded()
  }

  private func discard(_ reason: DiscardReason) {
    guard let run = active else { return }
    lastDiscard = (reason, run.index, run.side)
    discardedOnResign = reason == .alert
    tearDownRun()
    finished = []
    showDiscarded()
  }

  private func showDiscarded() {
    guard let last = lastDiscard else { return }
    let run = last.index + 1
    let reason = makeLabel(last.reason.sentence(run: run), font: Typography.body)
    reason.accessibilityIdentifier = "solo.discarded.reason"
    let which = makeLabel("Run \(run) of 6 · \(last.side == .react ? "Nitro UI list" : "Native list"). Its numbers are not used.",
                          font: Typography.caption, color: Palette.muted)
    let discarded = Self.sheet(tab: "discarded", title: "Run discarded", body: [reason, which])
    discarded.accessibilityIdentifier = "solo.discarded"
    let rules = ["The app leaves the foreground.", "The list is touched during the run.", "The thermal state changes.",
                 "A system alert appears."].map { text -> UIView in
      let dot = UIView()
      dot.backgroundColor = Palette.muted
      dot.layer.cornerRadius = 2
      dot.widthAnchor.constraint(equalToConstant: 4).isActive = true
      dot.heightAnchor.constraint(equalToConstant: 4).isActive = true
      return hstack([dot, makeLabel(text, font: UIFont.systemFont(ofSize: 14))], spacing: Metrics.space2)
    }
    let rulesSheet = Self.sheet(tab: "discard rules", title: "A run is discarded when", body: [vstack(rules, spacing: 4)])
    rulesSheet.accessibilityIdentifier = "solo.discardRules"
    let again = makeButton("Run again", style: .primary, wide: true) { [weak self] in self?.showReady() }
    again.accessibilityIdentifier = "solo.again"
    show(scrolling: [discarded, rulesSheet], bottom: again, identifier: "solo.discardedState")
  }

  // MARK: - Result

  private func showResult() {
    guard let series = SoloRunStore.shared.latest else { return showReady() }
    let native = series.stats(.native)
    let react = series.stats(.react)
    let heading = hstack([TagLabel("solo run", tone: .ink), makeLabel("Per side, from solo runs", font: Typography.heading, lines: 1), UIView()],
                         spacing: 10)
    let table = PercentileTableView(native: native, react: react)
    let runsPerSide = Self.plan.filter { $0 == .native }.count
    let counts = makeLabel("\(runsPerSide) runs per side · \(Self.framesText(native.frames, react.frames))",
                           font: UIFont.monospacedSystemFont(ofSize: 12, weight: .medium), color: Palette.muted)
    counts.accessibilityIdentifier = "solo.result.counts"
    let memory = makeLabel(
      "Memory, end minus start of a run, mean of \(runsPerSide), whole process: native list \(Self.deltaText(series.meanMemoryDeltaMB(.native)))"
        + " · Nitro UI list \(Self.deltaText(series.meanMemoryDeltaMB(.react)))",
      font: Typography.caption, color: Palette.muted)
    memory.accessibilityIdentifier = "solo.result.memory"
    var views: [UIView] = [heading, table, counts, memory]
    if series.hasManualRuns {
      let manual = makeLabel("Manual: the Nitro UI runs were scrolled by hand. This build cannot reach the list's scroll view.",
                             font: Typography.caption, color: Palette.riskDeep)
      manual.accessibilityIdentifier = "solo.result.manual"
      views.append(manual)
    } else {
      let unsupported = makeLabel(ScrollLink.unsupportedLookupLine, font: Typography.micro, color: Palette.muted)
      unsupported.accessibilityIdentifier = "solo.unsupportedLookup"
      views.append(unsupported)
    }
    if var conditions = series.conditions {
      conditions.sampleSize = native.frames + react.frames
      let line = ConditionsView(conditions, style: .line)
      line.accessibilityIdentifier = "solo.result.conditions"
      views.append(line)
    }
    views.append(chartCaption(native: native.frames, react: react.frames, runsPerSide: runsPerSide))
    let chart = makeButton("Open the frame interval chart", style: .secondary, wide: true) { [weak self] in
      self?.navigationController?.pushViewController(ChartsViewController(initial: .frame), animated: true)
    }
    chart.accessibilityIdentifier = "solo.openChart"
    let again = makeButton("Run again", style: .primary, wide: true) { [weak self] in self?.showReady() }
    again.accessibilityIdentifier = "solo.again"
    views.append(vstack([chart, again], spacing: Metrics.space2))
    show(scrolling: views, bottom: nil, identifier: "solo.result")
  }

  private func chartCaption(native: Int, react: Int, runsPerSide: Int) -> UIView {
    let rows: [(String, String)] = [
      ("Measures", "Frame interval"),
      ("Unit", "ms"),
      ("Source", "CADisplayLink timestamps"),
      ("Sample", "n = \(Self.framesPerSideText(native, react)) per side · \(runsPerSide) runs per side"),
    ]
    let lines = rows.map { label, value -> UIView in
      let name = makeLabel(label, font: Typography.caption, color: Palette.muted, lines: 1)
      name.widthAnchor.constraint(equalToConstant: 76).isActive = true
      let text = makeLabel(value, font: UIFont.monospacedSystemFont(ofSize: 12, weight: .medium))
      text.accessibilityIdentifier = "solo.caption.\(label.lowercased())"
      return hstack([name, text], alignment: .firstBaseline)
    }
    let caption = PlateView(content: vstack(lines, spacing: 4), fill: Palette.paper, edge: Palette.hairline, padding: Metrics.space3)
    caption.accessibilityIdentifier = "solo.caption"
    return caption
  }

  /// "1,200 frames each", or "1,198 native and 1,203 Nitro UI frames" when the sides differ.
  static func framesText(_ native: Int, _ react: Int) -> String {
    native == react
      ? "\(CompareSettings.itemsText(native)) frames each"
      : "\(CompareSettings.itemsText(native)) native and \(CompareSettings.itemsText(react)) Nitro UI frames"
  }

  static func framesPerSideText(_ native: Int, _ react: Int) -> String {
    native == react
      ? "\(CompareSettings.itemsText(native)) frames"
      : "\(CompareSettings.itemsText(native)) (native) and \(CompareSettings.itemsText(react)) (Nitro UI) frames"
  }

  static func deltaText(_ value: Double?) -> String {
    guard let value else { return "no data" }
    let text = Format.oneDecimal(value)
    return (text.hasPrefix("-") || text == "0.0" ? text : "+" + text) + " MB"
  }

  // MARK: - Layout

  static func sideTag(_ side: Side) -> TagLabel {
    side == .react ? TagLabel("Nitro UI list", tone: .react) : TagLabel("native list", tone: .host)
  }

  /// A sheet of the design: a small tab above a plate with an optional title.
  static func sheet(tab: String, title: String?, body: [UIView]) -> UIView {
    var views: [UIView] = []
    if let title { views.append(makeLabel(title, font: Typography.heading)) }
    views.append(contentsOf: body)
    let plate = PlateView(content: vstack(views, spacing: 6), fill: Palette.paper, edge: Palette.hairline, padding: Metrics.space3)
    return vstack([hstack([TagLabel(tab, tone: .muted, filled: false), UIView()]), plate], spacing: 4)
  }

  private func replaceContent(_ build: (UIView) -> Void) {
    view.subviews.forEach { $0.removeFromSuperview() }
    build(view)
  }

  /// A scrolling column, with an optional bar pinned at the bottom.
  private func show(scrolling views: [UIView], bottom: UIView?, identifier: String) {
    progress = nil
    replaceContent { root in
      let scroll = UIScrollView()
      scroll.accessibilityIdentifier = identifier
      scroll.alwaysBounceVertical = true
      let column = vstack(views, spacing: Metrics.space3)
      column.translatesAutoresizingMaskIntoConstraints = false
      scroll.translatesAutoresizingMaskIntoConstraints = false
      scroll.addSubview(column)
      root.addSubview(scroll)
      NSLayoutConstraint.activate([
        scroll.topAnchor.constraint(equalTo: root.safeAreaLayoutGuide.topAnchor),
        scroll.leadingAnchor.constraint(equalTo: root.leadingAnchor),
        scroll.trailingAnchor.constraint(equalTo: root.trailingAnchor),
        column.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: Metrics.space3),
        column.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -Metrics.space4),
        column.leadingAnchor.constraint(equalTo: root.safeAreaLayoutGuide.leadingAnchor, constant: Metrics.space4),
        column.trailingAnchor.constraint(equalTo: root.safeAreaLayoutGuide.trailingAnchor, constant: -Metrics.space4),
      ])
      if let bottom {
        let bar = UIView()
        bar.backgroundColor = Palette.paper
        let rule = UIView()
        rule.backgroundColor = Palette.hairline
        for view in [bar, rule, bottom] { view.translatesAutoresizingMaskIntoConstraints = false }
        root.addSubview(bar)
        bar.addSubview(rule)
        bar.addSubview(bottom)
        NSLayoutConstraint.activate([
          bar.topAnchor.constraint(equalTo: scroll.bottomAnchor),
          bar.leadingAnchor.constraint(equalTo: root.leadingAnchor),
          bar.trailingAnchor.constraint(equalTo: root.trailingAnchor),
          bar.bottomAnchor.constraint(equalTo: root.bottomAnchor),
          rule.topAnchor.constraint(equalTo: bar.topAnchor),
          rule.leadingAnchor.constraint(equalTo: bar.leadingAnchor),
          rule.trailingAnchor.constraint(equalTo: bar.trailingAnchor),
          rule.heightAnchor.constraint(equalToConstant: 1),
          bottom.topAnchor.constraint(equalTo: bar.topAnchor, constant: Metrics.space3),
          bottom.leadingAnchor.constraint(equalTo: root.safeAreaLayoutGuide.leadingAnchor, constant: Metrics.space4),
          bottom.trailingAnchor.constraint(equalTo: root.safeAreaLayoutGuide.trailingAnchor, constant: -Metrics.space4),
          bottom.bottomAnchor.constraint(equalTo: root.safeAreaLayoutGuide.bottomAnchor, constant: -Metrics.space3),
        ])
      } else {
        scroll.bottomAnchor.constraint(equalTo: root.bottomAnchor).isActive = true
      }
    }
  }
}

/// Reports the first touch on the list during a scripted run, without taking part in the gesture: it fails at once
/// and never cancels or delays the list's own touches.
@MainActor
final class TouchSpy: UIGestureRecognizer {
  var onTouch: (() -> Void)?

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    onTouch?()
    state = .failed
  }
}
