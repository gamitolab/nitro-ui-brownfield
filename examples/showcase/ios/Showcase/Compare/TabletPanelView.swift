import ShowcaseInstruments
import UIKit

/// The right-hand panel of Compare on a wide screen, states linked and result. Linked: the whole-process
/// readouts, the stress settings in force and "Start solo runs". Result: the last solo runs per side from
/// `SoloRunStore` (the solo result's table, run 2 of 3 per side as a line, the caption and conditions).
@MainActor
final class TabletPanelView: UIView {
  var onStartSoloRuns: (() -> Void)?
  var onAbout: (() -> Void)?
  private var showsResult = false
  private weak var readouts: ProcessReadoutsView?
  private let column = vstack([], spacing: Metrics.space4)

  override init(frame: CGRect) {
    super.init(frame: frame)
    accessibilityIdentifier = "compare.panel"
    column.translatesAutoresizingMaskIntoConstraints = false
    addSubview(column)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: topAnchor),
      column.bottomAnchor.constraint(equalTo: bottomAnchor),
      column.leadingAnchor.constraint(equalTo: leadingAnchor),
      column.trailingAnchor.constraint(equalTo: trailingAnchor),
    ])
    SoloRunStore.shared.changed.observe(owner: self) { [weak self] in self?.refresh() }
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override var accessibilityValue: String? {
    get { showsResult ? "result" : "linked" }
    set {}
  }

  /// The readouts shown in the linked state; nil when Compare uses them elsewhere.
  func setReadouts(_ readouts: ProcessReadoutsView?) {
    if readouts == nil, let current = self.readouts, current.superview != nil, current.isDescendant(of: self) {
      current.removeFromSuperview()
    }
    self.readouts = readouts
  }

  func refresh() {
    column.arrangedSubviews.forEach { $0.removeFromSuperview() }
    (showsResult ? resultViews() : linkedViews()).forEach(column.addArrangedSubview)
  }

  private func show(result: Bool) {
    showsResult = result
    refresh()
  }

  private func linkedViews() -> [UIView] {
    let heading = makeLabel("Both lists on screen", font: UIFont.systemFont(ofSize: 20, weight: .semibold))
    heading.accessibilityIdentifier = "compare.panel.heading"
    var views: [UIView] = [heading]
    if let readouts { views.append(readouts) }
    let settings = CompareSettings.current
    let rows = [
      ("Items", CompareSettings.itemsText(settings.items)),
      ("Cell", settings.cell == .image ? "Image" : "Text"),
      ("Scroll speed", settings.speed == .fast ? "Fast" : "Slow"),
      ("Run length", "\(RunProgressView.seconds(settings.runLengthS)) s"),
    ].map { name, value -> UIView in
      let text = makeLabel(value, font: UIFont.monospacedSystemFont(ofSize: 15, weight: .medium), lines: 1)
      text.accessibilityIdentifier = "compare.panel.setting.\(name.lowercased().replacingOccurrences(of: " ", with: ""))"
      let row = hstack([makeLabel(name, font: Typography.callout, color: Palette.muted, lines: 1), UIView(), text])
      row.heightAnchor.constraint(equalToConstant: 36).isActive = true
      return row
    }
    let sheet = SoloRunViewController.sheet(tab: "stress settings in force", title: nil, body: [vstack(rows, spacing: 0)])
    sheet.accessibilityIdentifier = "compare.panel.settings"
    views.append(sheet)
    let start = makeButton("Start solo runs", style: .primary, wide: true) { [weak self] in self?.onStartSoloRuns?() }
    start.accessibilityIdentifier = "compare.panel.startSoloRuns"
    let last = makeButton("Show last solo runs", style: .ghost) { [weak self] in self?.show(result: true) }
    last.accessibilityIdentifier = "compare.panel.showResult"
    views.append(vstack([start, hstack([UIView(), last, UIView()])], spacing: 4))
    return views
  }

  private func resultViews() -> [UIView] {
    let heading = hstack([TagLabel("solo run", tone: .ink), makeLabel("Last solo runs, per side", font: UIFont.systemFont(ofSize: 20, weight: .semibold), lines: 1),
                          UIView()], spacing: 10)
    heading.accessibilityIdentifier = "compare.panel.resultHeading"
    var views: [UIView] = [heading]
    if let series = SoloRunStore.shared.latest,
       let nativeIndex = FrameSeries.middleRunIndex(count: series.runs(.native).count),
       let reactIndex = FrameSeries.middleRunIndex(count: series.runs(.react).count) {
      let native = series.runs(.native)[nativeIndex]
      let react = series.runs(.react)[reactIndex]
      views.append(PercentileTableView(native: series.stats(.native), react: series.stats(.react), identifier: "compare.panel.table"))
      let chart = FrameIntervalChartView()
      chart.accessibilityIdentifier = "compare.panel.chart"
      chart.heightAnchor.constraint(equalToConstant: 120).isActive = true
      chart.content = .result(.init(
        native: FrameSeries.points(native.frames), react: FrameSeries.points(react.frames),
        periodMs: ShowTime.median(native.frames.periodsMs + react.frames.periodsMs),
        lengthS: max(native.settings.runLengthS, react.settings.runLengthS)))
      let legend = hstack([makeLegendItem("Native list", color: Palette.host),
                           makeLegendItem("Nitro UI list", color: Palette.react, dot: true), UIView()], spacing: Metrics.space4)
      views.append(vstack([legend, chart], spacing: 6))
      let runText = "run \(nativeIndex + 1) of \(series.runs(.native).count)"
      views.append(makeChartCaption(
        key: "panel", measures: "Frame interval", unit: "ms", source: "CADisplayLink timestamps",
        sample: "n = \(SoloRunViewController.framesPerSideText(native.frames.frames, react.frames.frames)) per side · \(runText)") {
          [weak self] in self?.onAbout?()
        })
      if let conditions = series.conditions {
        let line = ConditionsView(conditions, style: .line)
        line.accessibilityIdentifier = "compare.panel.conditions"
        views.append(line)
      }
    } else {
      let empty = makeLabel("No solo runs yet. Start solo runs records them.", font: Typography.callout)
      empty.accessibilityIdentifier = "compare.panel.empty"
      views.append(empty)
    }
    let again = makeButton("Run again", style: .primary, wide: true) { [weak self] in self?.onStartSoloRuns?() }
    again.accessibilityIdentifier = "compare.panel.runAgain"
    let live = makeButton("Show live readouts", style: .ghost) { [weak self] in self?.show(result: false) }
    live.accessibilityIdentifier = "compare.panel.showLinked"
    views.append(hstack([again, live], spacing: Metrics.space4))
    return views
  }
}
