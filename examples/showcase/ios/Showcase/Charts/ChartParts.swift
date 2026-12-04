import ShowcaseInstruments
import UIKit

// The parts of a chart sheet: the sheet frame and head, the caption, the empty and measuring blocks, the
// legends and the tables. Every number comes from a store; these views only lay it out.

/// A sheet of the design (`Nuib.Sheet`): a small tab above a plate. Ink tone by default; risk tone (red edge, risk
/// fill) when its result is "Not representative".
@MainActor
final class ChartSheetFrame: UIView {
  let body = vstack([], spacing: 6)
  private let tab: TagLabel
  private let plate = UIView()
  private var stamped = false

  init(tab text: String) {
    tab = TagLabel(text, tone: .muted, filled: false)
    super.init(frame: .zero)
    plate.layer.cornerRadius = Metrics.radiusPlate
    plate.layer.borderWidth = Metrics.borderPlate
    body.translatesAutoresizingMaskIntoConstraints = false
    plate.addSubview(body)
    NSLayoutConstraint.activate([
      body.topAnchor.constraint(equalTo: plate.topAnchor, constant: Metrics.space3),
      body.bottomAnchor.constraint(equalTo: plate.bottomAnchor, constant: -Metrics.space3),
      body.leadingAnchor.constraint(equalTo: plate.leadingAnchor, constant: Metrics.space3),
      body.trailingAnchor.constraint(equalTo: plate.trailingAnchor, constant: -Metrics.space3),
    ])
    let column = vstack([hstack([tab, UIView()]), plate], spacing: 4)
    column.translatesAutoresizingMaskIntoConstraints = false
    addSubview(column)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: topAnchor),
      column.bottomAnchor.constraint(equalTo: bottomAnchor),
      column.leadingAnchor.constraint(equalTo: leadingAnchor),
      column.trailingAnchor.constraint(equalTo: trailingAnchor),
    ])
    refreshTone()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func set(stamped: Bool) {
    self.stamped = stamped
    refreshTone()
  }

  func replaceBody(_ views: [UIView]) {
    body.arrangedSubviews.forEach { $0.removeFromSuperview() }
    views.forEach(body.addArrangedSubview)
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    refreshTone()
  }

  private func refreshTone() {
    plate.backgroundColor = stamped ? Palette.riskFill : Palette.paper
    plate.layer.borderColor = (stamped ? Palette.risk : Palette.line).resolvedColor(with: traitCollection).cgColor
    tab.set(tone: stamped ? .risk : .muted, filled: false)
  }
}

/// As designed: the "Not representative" stamp when it applies, the title, and "Show as table" / "Show as chart".
@MainActor
func makeChartHead(key: String, title: String, stamped: Bool, table: Bool, toggleEnabled: Bool,
                   toggle: @escaping @MainActor () -> Void) -> UIView {
  var views: [UIView] = []
  if stamped {
    let stamp = TagLabel("Not representative", tone: .risk)
    stamp.accessibilityIdentifier = "chart.\(key).stamp"
    views.append(stamp)
  }
  let heading = makeLabel(title, font: UIFont.systemFont(ofSize: 15, weight: .semibold), lines: 2)
  heading.accessibilityIdentifier = "chart.\(key).title"
  heading.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
  views.append(heading)
  let button = makeButton(table ? "Show as chart" : "Show as table", style: .secondary, action: toggle)
  button.isEnabled = toggleEnabled
  button.accessibilityIdentifier = "chart.\(key).toggle"
  button.setContentCompressionResistancePriority(.required, for: .horizontal)
  button.setContentHuggingPriority(.required, for: .horizontal)
  let row = hstack([vstack(views, spacing: 4, alignment: .leading), UIView(), button], alignment: .center)
  return row
}

/// `P-chart-caption`: what is measured, the unit, the source and the sample, and the link to About these numbers.
@MainActor
func makeChartCaption(key: String, measures: String, unit: String, source: String, sample: String,
                      about: @escaping @MainActor () -> Void) -> UIView {
  let text = NSMutableAttributedString(string: measures, attributes: [
    .font: UIFont.systemFont(ofSize: 13, weight: .semibold), .foregroundColor: Palette.ink,
  ])
  let muted: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 13), .foregroundColor: Palette.muted]
  text.append(NSAttributedString(string: " · ", attributes: muted))
  text.append(NSAttributedString(string: unit, attributes: [
    .font: UIFont.monospacedSystemFont(ofSize: 12, weight: .regular), .foregroundColor: Palette.muted,
  ]))
  text.append(NSAttributedString(string: " · \(source) · \(sample)", attributes: muted))
  let line = makeLabel()
  line.attributedText = text
  line.accessibilityIdentifier = "chart.\(key).caption"
  line.accessibilityValue = "\(measures) · \(unit) · \(source) · \(sample)"
  let link = makeButton("How this is measured", style: .ghost, action: about)
  link.setImage(UIImage(systemName: "info.circle"), for: .normal)
  link.accessibilityIdentifier = "chart.\(key).about"
  let rule = UIView()
  rule.backgroundColor = Palette.hairline
  rule.heightAnchor.constraint(equalToConstant: 1).isActive = true
  return vstack([rule, line, hstack([link, UIView()])], spacing: 4)
}

/// As designed: one sentence and the action that records the data.
@MainActor
func makeEmptyMeasure(key: String, text: String, action: (title: String, identifier: String, run: @MainActor () -> Void)?) -> UIView {
  let line = makeLabel(text, font: UIFont.systemFont(ofSize: 14))
  line.accessibilityIdentifier = "chart.\(key).empty"
  var views: [UIView] = [line]
  if let action {
    let button = makeButton(action.title, style: .primary, wide: true, action: action.run)
    button.accessibilityIdentifier = action.identifier
    views.append(button)
  }
  return vstack(views, spacing: Metrics.space3)
}

/// As designed: what is being recorded, its progress and, for the cycles, the current step as a pill. Never a
/// partial value.
@MainActor
func makeMeasuring(key: String, heading: String, progress: Double, label: String, detail: String,
                   steps: [String] = [], current: String? = nil) -> UIView {
  let title = makeLabel(heading, font: Typography.heading)
  title.accessibilityIdentifier = "chart.\(key).measuring"
  let bar = UIProgressView(progressViewStyle: .default)
  bar.progressTintColor = Palette.host
  bar.trackTintColor = Palette.hairline
  bar.progress = Float(min(max(progress, 0), 1))
  let caption = makeLabel(label, font: UIFont.monospacedSystemFont(ofSize: 12, weight: .regular), color: Palette.muted)
  caption.accessibilityIdentifier = "chart.\(key).measuring.label"
  var views: [UIView] = [title, bar, caption, makeLabel(detail, font: Typography.caption, color: Palette.muted)]
  if !steps.isEmpty {
    let pills = steps.map { step -> UIView in
      let pill = TagLabel(step, tone: step == current ? .ink : .muted, filled: step == current)
      pill.accessibilityIdentifier = "chart.\(key).step.\(step)"
      pill.accessibilityValue = step == current ? "current" : nil
      return pill
    }
    views.append(hstack(pills + [UIView()], spacing: Metrics.space2))
  }
  return vstack(views, spacing: Metrics.space2)
}

/// A legend entry: a short line (with a dot for the Nitro UI list) or a square swatch, and its name.
@MainActor
func makeLegendItem(_ name: String, color: UIColor, dot: Bool = false, swatch: Bool = false) -> UIView {
  let mark = UIView()
  mark.translatesAutoresizingMaskIntoConstraints = false
  let line = UIView()
  line.backgroundColor = color
  line.translatesAutoresizingMaskIntoConstraints = false
  mark.addSubview(line)
  var constraints = [mark.widthAnchor.constraint(equalToConstant: 14), mark.heightAnchor.constraint(equalToConstant: 10),
                     line.leadingAnchor.constraint(equalTo: mark.leadingAnchor), line.trailingAnchor.constraint(equalTo: mark.trailingAnchor),
                     line.centerYAnchor.constraint(equalTo: mark.centerYAnchor),
                     line.heightAnchor.constraint(equalToConstant: swatch ? 10 : 2)]
  if swatch { line.layer.cornerRadius = 2 }
  if dot {
    let circle = UIView()
    circle.backgroundColor = color
    circle.layer.cornerRadius = 3.5
    circle.translatesAutoresizingMaskIntoConstraints = false
    mark.addSubview(circle)
    constraints += [circle.widthAnchor.constraint(equalToConstant: 7), circle.heightAnchor.constraint(equalToConstant: 7),
                    circle.centerXAnchor.constraint(equalTo: mark.centerXAnchor), circle.centerYAnchor.constraint(equalTo: mark.centerYAnchor)]
  }
  NSLayoutConstraint.activate(constraints)
  return hstack([mark, makeLabel(name, font: UIFont.systemFont(ofSize: 13), lines: 1)], spacing: 6)
}

/// The summary rows of the design under the frame interval chart: one row per side with p50, p90, p99, max
/// and dropped "N of M", pooled over the runs of the side (the numbers of the solo result).
@MainActor
func makeIntervalSummary(key: String, native: PooledFrameStats, react: PooledFrameStats) -> UIView {
  let mono = UIFont.monospacedSystemFont(ofSize: 12, weight: .regular)
  let monoBold = UIFont.monospacedSystemFont(ofSize: 12, weight: .medium)
  func cell(_ text: String, _ font: UIFont, _ color: UIColor = Palette.ink) -> UILabel {
    let label = makeLabel(text, font: font, color: color, lines: 1)
    label.textAlignment = .right
    label.adjustsFontSizeToFitWidth = true
    label.minimumScaleFactor = 0.7
    return label
  }
  func row(_ name: UIView, _ cells: [UILabel], identifier: String?) -> UIView {
    name.widthAnchor.constraint(equalToConstant: 92).isActive = true
    let values = UIStackView(arrangedSubviews: cells)
    values.distribution = .fillEqually
    values.spacing = 4
    let line = hstack([name, values], spacing: 4)
    line.accessibilityIdentifier = identifier
    return line
  }
  func values(_ stats: PooledFrameStats) -> [UILabel] {
    [stats.p50Ms, stats.p90Ms, stats.p99Ms, stats.maxMs].map { cell($0.map(Format.oneDecimal) ?? "–", monoBold) }
  }
  /// Dropped frames on a line of their own under the side's percentiles: "N of M" does not fit a fifth column.
  func side(_ name: UIView, _ stats: PooledFrameStats, key side: String) -> UIView {
    let line = row(name, values(stats), identifier: nil)
    let dropped = makeLabel("dropped \(stats.droppedFrames) of \(CompareSettings.itemsText(stats.frames)) frames",
                            font: mono, color: Palette.muted, lines: 1)
    dropped.textAlignment = .right
    dropped.accessibilityIdentifier = "chart.\(key).summary.\(side).dropped"
    let block = vstack([line, dropped], spacing: 0)
    block.accessibilityIdentifier = "chart.\(key).summary.\(side)"
    block.accessibilityValue = summaryText(stats)
    return block
  }
  let header = row(makeLabel("ms", font: mono, color: Palette.muted, lines: 1),
                   ["p50", "p90", "p99", "max"].map { cell($0, mono, Palette.muted) }, identifier: nil)
  let nativeRow = side(makeLegendItem("Native list", color: Palette.host), native, key: "native")
  let reactRow = side(makeLegendItem("Nitro UI list", color: Palette.react, dot: true), react, key: "react")
  let note = makeLabel("All runs of each side, as in the solo result.", font: UIFont.systemFont(ofSize: 11), color: Palette.muted)
  let table = vstack([header, nativeRow, reactRow, note], spacing: 4)
  table.accessibilityIdentifier = "chart.\(key).summary"
  return table
}

private func summaryText(_ stats: PooledFrameStats) -> String {
  let ms = [stats.p50Ms, stats.p90Ms, stats.p99Ms, stats.maxMs].map { $0.map(Format.oneDecimal) ?? "–" }
  return "p50 \(ms[0]) · p90 \(ms[1]) · p99 \(ms[2]) · max \(ms[3]) · dropped \(stats.droppedFrames) of \(stats.frames)"
}

/// The full frame interval table: the solo result's per-side table (`PercentileTableView`), then frames and runs.
@MainActor
func makeIntervalTable(key: String, native: PooledFrameStats, react: PooledFrameStats) -> UIView {
  let table = PercentileTableView(native: native, react: react, identifier: "chart.\(key).table")
  let mono = UIFont.monospacedSystemFont(ofSize: 13, weight: .regular)
  func line(_ name: String, _ left: String, _ right: String, id: String) -> UIView {
    let label = makeLabel(name, font: UIFont.monospacedSystemFont(ofSize: 12, weight: .medium), color: Palette.muted, lines: 1)
    label.widthAnchor.constraint(equalToConstant: 62).isActive = true
    let a = makeLabel(left, font: mono, lines: 1)
    let b = makeLabel(right, font: mono, lines: 1)
    a.accessibilityIdentifier = "chart.\(key).table.\(id).native"
    b.accessibilityIdentifier = "chart.\(key).table.\(id).react"
    let values = UIStackView(arrangedSubviews: [a, b])
    values.distribution = .fillEqually
    values.spacing = Metrics.space2
    return hstack([label, values])
  }
  let frames = line("Frames", CompareSettings.itemsText(native.frames), CompareSettings.itemsText(react.frames), id: "frames")
  let runs = line("Runs", "\(native.runs) per side", "\(react.runs) per side", id: "runs")
  let note = makeLabel("Percentiles in ms over all \(native.runs) runs of each side, the numbers of the solo result. The chart draws one run.",
                       font: UIFont.systemFont(ofSize: 12), color: Palette.muted)
  return vstack([table, frames, runs, note], spacing: 6)
}

/// As designed: after cycle 20, whole process: live surfaces (must be 0), host objects still reachable, the slope
/// over cycles 5 to 20. No pass or fail colour.
@MainActor
func makeCycleStats(key: String, result: CycleStore.Result, inRow: Bool) -> UIView {
  let last = result.cycles.last
  let stats: [(id: String, label: String, value: String, unit: String)] = [
    ("live", "Live surfaces after the last close", last.map { String($0.liveHosts) } ?? "–", "surfaces"),
    ("reachable", "Host objects still reachable", last.map { String($0.reachableHosts) } ?? "–", "objects"),
    ("slope", "Slope, cycles 5 to 20", result.slopeKBPerCycle.map(Format.oneDecimal) ?? "–", "KB per cycle"),
  ]
  let views = stats.map { stat -> UIView in
    let value = makeLabel(stat.value, font: UIFont.monospacedSystemFont(ofSize: 20, weight: .medium), lines: 1)
    value.accessibilityIdentifier = "chart.\(key).stats.\(stat.id)"
    value.accessibilityValue = "\(stat.value) \(stat.unit)"
    let unit = makeLabel(stat.unit, font: UIFont.monospacedSystemFont(ofSize: 12, weight: .regular), color: Palette.muted, lines: 1)
    let label = makeLabel(stat.label, font: Typography.caption, color: Palette.muted, lines: 2)
    if inRow { return vstack([label, hstack([value, unit, UIView()], spacing: 4, alignment: .firstBaseline)], spacing: 2) }
    return hstack([label, UIView(), value, unit], spacing: 6, alignment: .firstBaseline)
  }
  let list: UIStackView
  if inRow {
    list = hstack(views, spacing: Metrics.space3, alignment: .top)
    list.distribution = .fillEqually
  } else {
    list = vstack(views, spacing: 6)
  }
  let scope = makeLabel("After cycle \(result.cycles.count) · whole process. The JS runtime stays alive by design.",
                        font: UIFont.systemFont(ofSize: 12), color: Palette.muted)
  scope.accessibilityIdentifier = "chart.\(key).runtimeNote"
  return vstack([list, scope], spacing: 6)
}

/// As designed: one row per cycle (footprint, delta, live hosts, reachable hosts) under a fixed header; the body
/// scrolls on a phone and a footnote says how many rows are visible.
@MainActor
func makeCycleTable(key: String, result: CycleStore.Result, visibleRows: Int?) -> UIView {
  let mono = UIFont.monospacedSystemFont(ofSize: 12, weight: .regular)
  func row(_ texts: [String], header: Bool, identifier: String?) -> UIView {
    let cells = texts.map { text -> UILabel in
      let label = makeLabel(text, font: header ? UIFont.systemFont(ofSize: 11, weight: .medium) : mono,
                            color: header ? Palette.muted : Palette.ink, lines: header ? 2 : 1)
      label.textAlignment = .right
      return label
    }
    cells.first?.textAlignment = .left
    let line = UIStackView(arrangedSubviews: cells)
    line.distribution = .fillEqually
    line.spacing = 4
    line.alignment = .center
    line.heightAnchor.constraint(equalToConstant: header ? 32 : 24).isActive = true
    line.accessibilityIdentifier = identifier
    if !header { line.accessibilityValue = texts.joined(separator: " · ") }
    return line
  }
  let deltas = result.deltasMB
  var rows: [UIView] = []
  if let baseline = result.baselineBytes {
    rows.append(row(["before", Format.oneDecimal(MemoryMath.megabytes(Double(baseline))), "", "", ""], header: false,
                    identifier: "chart.\(key).table.row.0"))
  }
  for (index, cycle) in result.cycles.enumerated() {
    let delta = deltas.map { SoloRunViewController.deltaText($0[index]).replacingOccurrences(of: " MB", with: "") } ?? "–"
    rows.append(row([String(index + 1), Format.oneDecimal(MemoryMath.megabytes(Double(cycle.footprintBytes))), delta,
                     String(cycle.liveHosts), String(cycle.reachableHosts)], header: false,
                    identifier: "chart.\(key).table.row.\(index + 1)"))
  }
  let header = row(["Cycle", "Memory, MB", "Change, MB", "Live surfaces", "Host objects"], header: true, identifier: nil)
  let rule = UIView()
  rule.backgroundColor = Palette.line
  rule.heightAnchor.constraint(equalToConstant: 1).isActive = true
  let body = vstack(rows, spacing: 0)
  var views: [UIView] = [header, rule]
  if let visibleRows {
    let scroll = UIScrollView()
    scroll.accessibilityIdentifier = "chart.\(key).table.body"
    body.translatesAutoresizingMaskIntoConstraints = false
    scroll.addSubview(body)
    NSLayoutConstraint.activate([
      body.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
      body.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
      body.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor),
      body.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor),
      scroll.heightAnchor.constraint(equalToConstant: CGFloat(visibleRows) * 24),
    ])
    views.append(scroll)
  } else {
    views.append(body)
  }
  let shown = visibleRows.map { min($0, rows.count) } ?? rows.count
  let foot = shown < rows.count
    ? "Showing \(shown) of \(rows.count) rows; scroll for the rest. Memory is rounded to one decimal."
    : "Memory is rounded to one decimal; change is from the row above."
  views.append(makeLabel(foot, font: UIFont.systemFont(ofSize: 12), color: Palette.muted))
  let table = vstack(views, spacing: 2)
  table.accessibilityIdentifier = "chart.\(key).table"
  return table
}

/// The names of the bar segments, as the legend and the table write them.
func segmentName(_ segment: ShowTime.Segment) -> String {
  switch segment {
  case .createHermes: "createHermes"
  case .prepareBytecode: "prepareBytecode"
  case .evaluate: "evaluate"
  case .mount: "mount"
  case .other: "other"
  case .waitForFrame: "wait for frame"
  }
}

/// As designed: a swatch per segment with its cold and warm medians in ms.
@MainActor
func makeStageLegend(key: String, cold: ShowTime.Breakdown?, warm: ShowTime.Breakdown?, columns: Int) -> UIView {
  let present = ShowTime.Segment.allCases.filter { cold?.medianMs($0) != nil || warm?.medianMs($0) != nil }
  let items = present.map { segment -> UIView in
    let values = [cold?.medianMs(segment), warm?.medianMs(segment)].map { $0.map(Format.oneDecimal) ?? "–" }
    let text = cold == nil ? values[1] : (warm == nil ? values[0] : "\(values[0]) / \(values[1])")
    let item = hstack([makeLegendItem(segmentName(segment), color: StageBarsView.color(segment), swatch: true),
                       makeLabel(text, font: UIFont.monospacedSystemFont(ofSize: 12, weight: .regular), color: Palette.muted, lines: 1),
                       UIView()], spacing: 6)
    item.accessibilityIdentifier = "chart.\(key).legend.\(segment.rawValue)"
    item.accessibilityValue = text
    return item
  }
  let rows = stride(from: 0, to: items.count, by: columns).map { start -> UIView in
    var slice = Array(items[start..<min(start + columns, items.count)])
    while slice.count < columns { slice.append(UIView()) }
    let row = hstack(slice, spacing: Metrics.space2)
    row.distribution = .fillEqually
    return row
  }
  let unit = cold == nil ? "ms, warm" : (warm == nil ? "ms, cold" : "ms, cold / warm")
  let legend = vstack(rows + [makeLabel(unit, font: UIFont.monospacedSystemFont(ofSize: 11, weight: .regular), color: Palette.muted)],
                      spacing: 4)
  legend.accessibilityIdentifier = "chart.\(key).legend"
  return legend
}

/// As designed: stage by stage, cold and warm medians, then the totals and the sample counts.
@MainActor
func makeStageTable(key: String, cold: ShowTime.Breakdown, warm: ShowTime.Breakdown) -> UIView {
  let mono = UIFont.monospacedSystemFont(ofSize: 13, weight: .regular)
  func row(_ name: String, _ left: String, _ right: String, id: String?, header: Bool = false) -> UIView {
    let label = makeLabel(name, font: header ? UIFont.systemFont(ofSize: 12, weight: .medium) : UIFont.monospacedSystemFont(ofSize: 12, weight: .medium),
                          color: Palette.muted, lines: 1)
    let a = makeLabel(left, font: header ? UIFont.systemFont(ofSize: 12, weight: .medium) : mono, color: header ? Palette.muted : Palette.ink, lines: 1)
    let b = makeLabel(right, font: header ? UIFont.systemFont(ofSize: 12, weight: .medium) : mono, color: header ? Palette.muted : Palette.ink, lines: 1)
    a.textAlignment = .right
    b.textAlignment = .right
    if let id {
      a.accessibilityIdentifier = "chart.\(key).table.\(id).cold"
      b.accessibilityIdentifier = "chart.\(key).table.\(id).warm"
    }
    let line = UIStackView(arrangedSubviews: [label, a, b])
    line.distribution = .fillEqually
    line.heightAnchor.constraint(equalToConstant: 26).isActive = true
    return line
  }
  func ms(_ value: Double?) -> String { value.map(Format.oneDecimal) ?? "–" }
  var rows = [row("Stage, ms", "Cold median", "Warm median", id: nil, header: true)]
  for segment in ShowTime.Segment.allCases where cold.medianMs(segment) != nil || warm.medianMs(segment) != nil {
    rows.append(row(segmentName(segment), ms(cold.medianMs(segment)), ms(warm.medianMs(segment)), id: segment.rawValue))
  }
  rows.append(row("Total, median", ms(cold.totalMedianMs), ms(warm.totalMedianMs), id: "total"))
  rows.append(row("Fastest sample", ms(cold.fastestMs), ms(warm.fastestMs), id: "fastest"))
  rows.append(row("Slowest sample", ms(cold.slowestMs), ms(warm.slowestMs), id: "slowest"))
  rows.append(row("Samples", "\(cold.count) launches", String(warm.count), id: "samples"))
  let note = makeLabel("A warm surface has no createHermes, prepareBytecode or evaluate: the runtime is already ready. "
                       + "Each stage is the median over the samples that ran it; other is time to live no stage covers.",
                       font: UIFont.systemFont(ofSize: 12), color: Palette.muted)
  let table = vstack(rows + [note], spacing: 0)
  table.setCustomSpacing(Metrics.space2, after: rows[rows.count - 1])
  table.accessibilityIdentifier = "chart.\(key).table"
  return table
}
