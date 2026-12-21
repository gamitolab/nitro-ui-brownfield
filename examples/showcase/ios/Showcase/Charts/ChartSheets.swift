import ShowcaseInstruments
import UIKit

/// The three charts of the Charts tab and what a chart sheet can ask its screen to do.
enum ChartKind: String, CaseIterable {
  case frame, memory, firstFrame

  var title: String {
    switch self {
    case .frame: "Frame interval"
    case .memory: "Memory"
    case .firstFrame: "First frame"
    }
  }
}

/// What the sheets ask of the screen that shows them: navigation and the runs that need a surface in the window.
@MainActor
final class ChartActions {
  /// Hosts of the cycles and of the warm samples mount here: in the window, sized, nearly transparent and not
  /// touchable, as in the Lifecycle inspector.
  let tray = UIView()
  private lazy var runner = CycleRunner(tray: tray)
  weak var screen: UIViewController?

  init() {
    tray.alpha = 0.01
    tray.isUserInteractionEnabled = false
    tray.accessibilityElementsHidden = true
  }

  /// Pins the tray at the bottom of `view`, behind everything else.
  func install(in view: UIView) {
    tray.translatesAutoresizingMaskIntoConstraints = false
    view.insertSubview(tray, at: 0)
    NSLayoutConstraint.activate([
      tray.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      tray.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      tray.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
      tray.heightAnchor.constraint(equalToConstant: 160),
    ])
  }

  var isBusy: Bool { CycleStore.shared.isRunning || WarmSampleStore.shared.recording != nil || runner.isRunning }

  func runCycles() {
    guard !isBusy else { return }
    Task { @MainActor in _ = await CycleStore.shared.run(runner) }
  }

  func recordWarmSamples() {
    guard !isBusy else { return }
    Task { @MainActor in _ = await WarmSampleStore.shared.record(with: runner) }
  }

  func openSoloRuns() { screen?.navigationController?.pushViewController(SoloRunViewController(), animated: true) }

  func openAbout() { screen?.navigationController?.pushViewController(AboutNumbersViewController(), animated: true) }
}

/// One chart sheet with its caption and, on a phone, its conditions (`P-conditions`). It reads its store and rebuilds
/// itself when the store changes; "Show as table" swaps the chart for its table. `wide` is the video layout.
@MainActor
class ChartSheetView: UIView {
  let kind: ChartKind
  let actions: ChartActions
  let frameView: ChartSheetFrame
  private let column = vstack([], spacing: Metrics.space2)
  var showsTable = false
  var wide = false { didSet { if wide != oldValue { refresh() } } }
  var showsConditions = true { didSet { refresh() } }
  /// The state the sheet shows, as the device pass reads it from the sheet's accessibility value.
  private(set) var state = "no-data"
  private var needsRebuild = false

  init(kind: ChartKind, tab: String, actions: ChartActions) {
    self.kind = kind
    self.actions = actions
    frameView = ChartSheetFrame(tab: tab)
    super.init(frame: .zero)
    accessibilityIdentifier = "chart.\(kind.rawValue)"
    column.translatesAutoresizingMaskIntoConstraints = false
    addSubview(column)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: topAnchor),
      column.bottomAnchor.constraint(equalTo: bottomAnchor),
      column.leadingAnchor.constraint(equalTo: leadingAnchor),
      column.trailingAnchor.constraint(equalTo: trailingAnchor),
    ])
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override var accessibilityValue: String? {
    get { state }
    set {}
  }

  var key: String { kind.rawValue }

  /// Rebuilds the sheet from its store: now while it is in a window, otherwise once it is in one again.
  ///
  /// A `UIStackView` holds an arranged view that was removed until its next layout pass, and outside a window that
  /// pass does not come. A hidden sheet that rebuilt on every store change kept every set of old views (issue #56).
  func refresh() {
    guard window != nil else {
      needsRebuild = true
      return
    }
    rebuild()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil, needsRebuild { rebuild() }
  }

  private func rebuild() {
    needsRebuild = false
    let content = build()
    state = content.state + (content.stamped ? " · not representative" : "")
    frameView.set(stamped: content.stamped)
    let head = makeChartHead(key: key, title: content.title, stamped: content.stamped, table: showsTable && content.canTable,
                             toggleEnabled: content.canTable) { [weak self] in self?.toggleTable() }
    frameView.replaceBody([head] + content.body)
    var views: [UIView] = [frameView, makeChartCaption(key: key, measures: content.measures, unit: content.unit,
                                                       source: content.source, sample: content.sample) { [weak self] in
      self?.actions.openAbout()
    }]
    if showsConditions {
      let conditions = ConditionsView(content.conditions ?? ConditionsProbe.current(), style: .line)
      conditions.accessibilityIdentifier = "chart.\(key).conditions"
      views.append(conditions)
    }
    column.arrangedSubviews.forEach { $0.removeFromSuperview() }
    views.forEach(column.addArrangedSubview)
  }

  private func toggleTable() {
    showsTable.toggle()
    refresh()
  }

  struct Content {
    var state: String
    var title: String
    var stamped = false
    var canTable = false
    var body: [UIView]
    var measures: String
    var unit: String
    var source: String
    var sample: String
    /// The conditions of the result; nil shows the conditions of this session.
    var conditions: RunConditions?
  }

  /// What the sheet shows now; each chart overrides it.
  func build() -> Content { fatalError("each chart builds its own content") }
}

/// Frame interval: one run per side (run 2 of 3) from `SoloRunStore`, the refresh period rule, the legend and
/// the pooled summary; the table is the pooled per-side table of the solo result.
@MainActor
final class FrameIntervalSheet: ChartSheetView {
  init(actions: ChartActions) {
    super.init(kind: .frame, tab: "frame interval", actions: actions)
    SoloRunStore.shared.changed.observe(owner: self) { [weak self] in self?.refresh() }
    refresh()
  }

  override func build() -> Content {
    let store = SoloRunStore.shared
    let measures = "Frame interval of the UI thread during a scripted scroll"
    let source = "CADisplayLink timestamps"
    let chart = FrameIntervalChartView()
    chart.accessibilityIdentifier = "chart.frame.plot"
    chart.heightAnchor.constraint(equalToConstant: wide ? 170 : 160).isActive = true

    if let progress = store.progress {
      chart.content = .measuring
      let side = progress.side == .react ? "Nitro UI list" : "Native list"
      let measuring = makeMeasuring(
        key: key, heading: "Run \(progress.run) of \(progress.of) in progress",
        progress: Double(progress.run - 1) / Double(progress.of), label: "\(side) · run \(progress.run) of \(progress.of)",
        detail: "Recording frame interval and memory. Do not touch the list. Nothing is drawn until the runs end.")
      return Content(state: "measuring", title: "Solo runs, recording", body: [chart, measuring], measures: measures,
                     unit: "ms", source: source, sample: "recording, no partial numbers")
    }
    guard let series = store.latest,
          let nativeIndex = FrameSeries.middleRunIndex(count: series.runs(.native).count),
          let reactIndex = FrameSeries.middleRunIndex(count: series.runs(.react).count)
    else {
      chart.content = .empty
      let empty = makeEmptyMeasure(key: key, text: "No runs yet. Solo runs record this.",
                                   action: ("Start solo runs", "chart.frame.startSoloRuns", { [weak self] in self?.actions.openSoloRuns() }))
      return Content(state: "no-data", title: "No runs yet", body: [chart, empty], measures: measures, unit: "ms",
                     source: source, sample: "n = 0 runs recorded")
    }
    let nativeRuns = series.runs(.native)
    let reactRuns = series.runs(.react)
    let native = nativeRuns[nativeIndex]
    let react = reactRuns[reactIndex]
    let conditions = series.conditions
    let stamped = conditions.map { !$0.isRepresentative } ?? false
    let lengthS = max(native.settings.runLengthS, react.settings.runLengthS)
    let runText = "run \(nativeIndex + 1) of \(nativeRuns.count)"
    let title = "Run \(nativeIndex + 1) of \(nativeRuns.count) · \(RunProgressView.seconds(lengthS)) s scroll"
    let sample = "n = \(SoloRunViewController.framesPerSideText(native.frames.frames, react.frames.frames)) per side, \(runText)"
    let nativeStats = series.stats(.native)
    let reactStats = series.stats(.react)
    var body: [UIView]
    if showsTable {
      body = [makeIntervalTable(key: key, native: nativeStats, react: reactStats)]
    } else {
      chart.content = .result(.init(
        native: FrameSeries.points(native.frames), react: FrameSeries.points(react.frames),
        periodMs: ShowTime.median(native.frames.periodsMs + react.frames.periodsMs), lengthS: lengthS))
      let legend = hstack([makeLegendItem("Native list", color: Palette.host),
                           makeLegendItem("Nitro UI list", color: Palette.react, dot: true), UIView()], spacing: Metrics.space4)
      legend.accessibilityIdentifier = "chart.frame.legend"
      let summary = makeIntervalSummary(key: key, native: nativeStats, react: reactStats)
      if wide {
        let side = vstack([legend, summary], spacing: 6)
        side.widthAnchor.constraint(equalToConstant: 330).isActive = true
        body = [hstack([chart, side], spacing: Metrics.space4, alignment: .top)]
      } else {
        body = [chart, legend, summary]
      }
    }
    if series.hasManualRuns {
      let manual = makeLabel("Manual: the Nitro UI runs were scrolled by hand.", font: Typography.caption, color: Palette.riskDeep)
      manual.accessibilityIdentifier = "chart.frame.manual"
      body.append(manual)
    }
    return Content(state: showsTable ? "table" : "result", title: title, stamped: stamped, canTable: true, body: body,
                   measures: measures, unit: "ms", source: source, sample: sample, conditions: conditions)
  }
}

/// Memory across cycles: the 20 cycles of `CycleStore` (the Lifecycle inspector writes the same store).
@MainActor
final class MemorySheet: ChartSheetView {
  init(actions: ChartActions) {
    super.init(kind: .memory, tab: "memory", actions: actions)
    CycleStore.shared.changed.observe(owner: self) { [weak self] in self?.refresh() }
    WarmSampleStore.shared.changed.observe(owner: self) { [weak self] in self?.refresh() }
    refresh()
  }

  override func build() -> Content {
    let store = CycleStore.shared
    let measures = "Memory after each close"
    let source = "phys_footprint"
    let chart = CycleChartView()
    chart.accessibilityIdentifier = "chart.memory.plot"
    chart.heightAnchor.constraint(equalToConstant: 160).isActive = true
    let run: (title: String, identifier: String, run: @MainActor () -> Void) =
      ("Run 20 cycles", "chart.memory.runCycles", { [weak self] in self?.actions.runCycles() })

    if let progress = store.progress {
      chart.content = .measuring
      let measuring = makeMeasuring(
        key: key, heading: "Cycle \(progress.cycle) of \(progress.of)", progress: Double(progress.cycle - 1) / Double(progress.of),
        label: "\(progress.cycle) of \(progress.of) cycles · whole process",
        detail: "Recording memory after each close. Nothing is drawn until the 20 cycles end.",
        steps: ["mounting", "live", "closed"], current: progress.step.rawValue)
      return Content(state: "measuring", title: "20 cycles, recording", body: [chart, measuring], measures: measures,
                     unit: "MB", source: source, sample: "recording, no partial numbers")
    }
    guard let result = store.latest else {
      chart.content = .empty
      let empty = makeEmptyMeasure(key: key, text: "Mount and close a surface 20 times to see whether memory comes back.",
                                   action: actions.isBusy ? nil : run)
      return Content(state: "no-data", title: "No cycles yet", body: [chart, empty], measures: measures, unit: "MB",
                     source: source, sample: "n = 0 cycles recorded")
    }
    let stamped = !result.conditions.isRepresentative
    var body: [UIView]
    if showsTable {
      body = [makeCycleTable(key: key, result: result, visibleRows: wide ? nil : 10)]
    } else {
      chart.content = .result(.init(baselineMB: result.baselineBytes.map { MemoryMath.megabytes(Double($0)) },
                                    footprintsMB: result.footprints.map(MemoryMath.megabytes)))
      let legend = hstack([makeLegendItem("Memory (whole process)", color: Palette.lib), UIView()])
      body = [chart, legend, makeCycleStats(key: key, result: result, inRow: wide)]
    }
    let again = makeButton("Run 20 cycles again", style: .ghost, action: run.run)
    again.accessibilityIdentifier = "chart.memory.runAgain"
    again.isEnabled = !actions.isBusy
    body.append(hstack([again, UIView()]))
    return Content(state: showsTable ? "table" : "result", title: "\(result.cycles.count) mount-close cycles", stamped: stamped,
                   canTable: true, body: body, measures: measures, unit: "MB", source: source,
                   sample: "n = \(result.cycles.count) cycles · whole process", conditions: result.conditions)
  }
}

/// Show to first frame: cold (the last 10 launches on disk) and warm (this process) medians, stage by stage.
@MainActor
final class FirstFrameSheet: ChartSheetView {
  init(actions: ChartActions) {
    super.init(kind: .firstFrame, tab: "show to first frame", actions: actions)
    WarmSampleStore.shared.changed.observe(owner: self) { [weak self] in self?.refresh() }
    CycleStore.shared.changed.observe(owner: self) { [weak self] in self?.refresh() }
    refresh()
  }

  override func build() -> Content {
    let set = ShowSampleSet.current()
    let capacity = ShowTime.ColdLog.capacity
    let coldFull = set.cold.count >= capacity
    let measures = "Show to first frame after live"
    let source = "SurfaceTimings and CADisplayLink"
    let bars = StageBarsView()
    bars.accessibilityIdentifier = "chart.firstFrame.plot"
    bars.heightAnchor.constraint(equalToConstant: StageBarsView.rowHeight * 2 + 22).isActive = true
    let stamped = set.conditions.map { !$0.isRepresentative } ?? false
    func bar(_ samples: [ShowTime.ColdSample]) -> StageBarsView.Bar? {
      samples.isEmpty ? nil : StageBarsView.Bar(breakdown: ShowTime.Breakdown.of(samples.map(\.sample)), totals: samples.map(\.sample.totalMs))
    }
    let warmBar = bar(set.warm)
    let recording = WarmSampleStore.shared.recording
    let recordTitle = recording.map { "Recording warm samples, \($0) of \(WarmSampleStore.capacity)" } ?? "Record 10 warm samples"
    let record = makeButton(recordTitle, style: set.warm.isEmpty ? .primary : .secondary, wide: true) { [weak self] in
      self?.actions.recordWarmSamples()
    }
    record.accessibilityIdentifier = "chart.firstFrame.recordWarm"
    record.isEnabled = !actions.isBusy
    let note = makeLabel("Ends at the first frame callback after live, not at pixels on the glass. There is no native bar: "
                         + "a native screen has no runtime to boot.", font: Typography.caption, color: Palette.muted)
    note.accessibilityIdentifier = "chart.firstFrame.note"
    let coldText = "cold \(set.cold.count) of \(capacity) launches"

    if !coldFull && warmBar == nil {
      bars.content = .empty
      let empty = makeLabel("Open a surface to record a warm sample. Cold needs a fresh launch.", font: UIFont.systemFont(ofSize: 14))
      empty.accessibilityIdentifier = "chart.firstFrame.empty"
      return Content(state: "no-data", title: "Nothing recorded", stamped: stamped, body: [bars, empty, record],
                     measures: measures, unit: "ms", source: source,
                     sample: set.cold.isEmpty ? "n = 0 samples recorded" : coldText, conditions: set.conditions)
    }
    if !coldFull, let warmBar {
      bars.content = .warmOnly(warm: warmBar, coldCount: set.cold.count)
      let legend = makeStageLegend(key: key, cold: nil, warm: warmBar.breakdown, columns: wide ? 3 : 2)
      return Content(state: "warm-only", title: "Warm recorded, cold pending", stamped: stamped,
                     body: [bars, legend, note, record], measures: measures, unit: "ms", source: source,
                     sample: "warm n = \(set.warm.count) · \(coldText)", conditions: set.conditions)
    }
    let coldBar = bar(set.cold)!
    var body: [UIView]
    if showsTable {
      body = [makeStageTable(key: key, cold: coldBar.breakdown, warm: warmBar?.breakdown ?? ShowTime.Breakdown.of([]))]
    } else {
      bars.content = .result(cold: coldBar, warm: warmBar)
      body = [bars, makeStageLegend(key: key, cold: coldBar.breakdown, warm: warmBar?.breakdown, columns: wide ? 3 : 2), note]
    }
    body.append(record)
    return Content(state: showsTable ? "table" : "result", title: "Cold and warm medians", stamped: stamped, canTable: true,
                   body: body, measures: measures, unit: "ms", source: source,
                   sample: "cold n = \(set.cold.count) launches · warm n = \(set.warm.count)", conditions: set.conditions)
  }
}
