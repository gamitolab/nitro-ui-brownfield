import ShowcaseInstruments
import UIKit

/// The base of the native charts: drawn with Core Graphics in `draw(_:)`, again after a trait
/// change (dark mode). No chart library. One y axis, no smoothing, no area fill. Its accessibility value says what is
/// drawn (axes, series, points), for the device pass: the marks themselves are not accessibility elements.
@MainActor
class ChartCanvas: UIView {
  /// What the accessibility value reports.
  private(set) var summary = "empty"

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .clear
    contentMode = .redraw
    isAccessibilityElement = true
    accessibilityTraits = .image
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override var accessibilityValue: String? {
    get { summary }
    set {}
  }

  func describe(_ text: String) {
    summary = text
    setNeedsDisplay()
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    setNeedsDisplay()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    setNeedsDisplay()
  }

  // MARK: - Drawing helpers

  func resolved(_ color: UIColor) -> UIColor { color.resolvedColor(with: traitCollection) }

  /// Draws `text` with its anchor (0 left or top, 0.5 centre, 1 right or bottom) at `point`; returns its frame.
  @discardableResult
  func draw(_ text: String, at point: CGPoint, anchorX: CGFloat = 0, anchorY: CGFloat = 0.5, size: CGFloat = 10,
            weight: UIFont.Weight = .regular, mono: Bool = true, color: UIColor = Palette.muted) -> CGRect {
    let font = mono ? UIFont.monospacedSystemFont(ofSize: size, weight: weight) : UIFont.systemFont(ofSize: size, weight: weight)
    let attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: resolved(color)]
    let measured = (text as NSString).size(withAttributes: attributes)
    let origin = CGPoint(x: point.x - measured.width * anchorX, y: point.y - measured.height * anchorY)
    (text as NSString).draw(at: origin, withAttributes: attributes)
    return CGRect(origin: origin, size: measured)
  }

  /// The colour behind the chart (the sheet's plate), for label backgrounds.
  func surroundingColor() -> UIColor {
    var view: UIView? = superview
    while let current = view {
      if let color = current.backgroundColor, color.cgColor.alpha > 0 { return color }
      view = current.superview
    }
    return Palette.page
  }

  /// Fills `frame` (grown by a small margin) with the surrounding colour, so a label drawn on it reads over the lines.
  func fillPlate(_ frame: CGRect) {
    resolved(surroundingColor()).setFill()
    UIBezierPath(roundedRect: frame.insetBy(dx: -3, dy: -1), cornerRadius: 3).fill()
  }

  /// The size `draw` would give `text`.
  func measure(_ text: String, size: CGFloat, weight: UIFont.Weight = .regular, mono: Bool = true) -> CGSize {
    let font = mono ? UIFont.monospacedSystemFont(ofSize: size, weight: weight) : UIFont.systemFont(ofSize: size, weight: weight)
    return (text as NSString).size(withAttributes: [.font: font])
  }

  func strokeLine(from start: CGPoint, to end: CGPoint, color: UIColor, width: CGFloat = 1, dash: [CGFloat]? = nil) {
    let path = UIBezierPath()
    path.move(to: start)
    path.addLine(to: end)
    path.lineWidth = width
    if let dash { path.setLineDash(dash, count: dash.count, phase: 0) }
    resolved(color).setStroke()
    path.stroke()
  }

  func dot(at point: CGPoint, radius: CGFloat, color: UIColor, ring: UIColor? = nil) {
    let path = UIBezierPath(ovalIn: CGRect(x: point.x - radius, y: point.y - radius, width: radius * 2, height: radius * 2))
    resolved(color).setFill()
    path.fill()
    if let ring {
      path.lineWidth = 1
      resolved(ring).setStroke()
      path.stroke()
    }
  }

  /// Horizontal grid lines and the tick labels of a y axis, in the gutter left of `plot`.
  func drawYAxis(_ axis: ChartAxis, in plot: CGRect, label: (Double) -> String) {
    for tick in axis.ticks {
      let y = plot.maxY - CGFloat(axis.fraction(tick)) * plot.height
      strokeLine(from: CGPoint(x: plot.minX, y: y), to: CGPoint(x: plot.maxX, y: y), color: Palette.hairline)
      draw(label(tick), at: CGPoint(x: plot.minX - 4, y: y), anchorX: 1)
    }
  }

  /// "Drawn when … end": the frame of a chart while it records (rule 6: nothing is drawn during a run).
  func drawCentred(_ text: String, in plot: CGRect) {
    draw(text, at: CGPoint(x: plot.midX, y: plot.midY), anchorX: 0.5, size: 12, mono: false, color: Palette.muted)
  }

  /// Tick labels: whole numbers without a decimal, else one decimal.
  static func tickText(_ value: Double) -> String {
    value == value.rounded() ? String(Int(value)) : Format.oneDecimal(value)
  }
}

/// Frame interval over one solo run per side. Time on x (s), interval on y (ms) from 0, one dashed rule at the
/// refresh period, native list host blue, Nitro UI list amber with dot markers, a direct label at each line end.
@MainActor
final class FrameIntervalChartView: ChartCanvas {
  struct Result {
    let native: [FrameSeries.Point]
    let react: [FrameSeries.Point]
    /// The median refresh period of the drawn runs, ms.
    let periodMs: Double?
    let lengthS: Double
  }

  enum Content {
    case empty, measuring
    case result(Result)
  }

  var content = Content.empty {
    didSet { describe(Self.summary(content)) }
  }

  override init(frame: CGRect) {
    super.init(frame: frame)
    describe(Self.summary(content))
  }

  private static func axes(_ content: Content) -> (x: ChartAxis, y: ChartAxis) {
    guard case .result(let result) = content else {
      return (ChartAxis.nice(lower: 0, upper: 10, maxTicks: 6), ChartAxis.nice(lower: 0, upper: 20))
    }
    let top = max((result.native + result.react).map(\.intervalMs).max() ?? 0, result.periodMs ?? 0)
    return (ChartAxis.nice(lower: 0, upper: result.lengthS, maxTicks: 6), ChartAxis.nice(lower: 0, upper: top))
  }

  private static func summary(_ content: Content) -> String {
    switch content {
    case .empty: return "empty"
    case .measuring: return "measuring, nothing drawn"
    case .result(let result):
      let axes = axes(content)
      var parts = ["native \(result.native.count) points", "Nitro UI \(result.react.count) points",
                   "y 0 to \(tickText(axes.y.upper)) ms", "x 0 to \(tickText(axes.x.upper)) s"]
      if let period = result.periodMs { parts.append("refresh period \(Format.oneDecimal(period)) ms") }
      return parts.joined(separator: " · ")
    }
  }

  override func draw(_ rect: CGRect) {
    let plot = bounds.inset(by: UIEdgeInsets(top: 16, left: 30, bottom: 18, right: 6))
    guard plot.width > 0, plot.height > 0 else { return }
    let (xAxis, yAxis) = Self.axes(content)
    drawYAxis(yAxis, in: plot, label: Self.tickText)
    draw("ms", at: CGPoint(x: plot.minX - 4, y: plot.minY - 12), anchorX: 1)
    for tick in xAxis.ticks {
      let x = plot.minX + CGFloat(xAxis.fraction(tick)) * plot.width
      let text = tick == xAxis.upper ? "\(Self.tickText(tick)) s" : Self.tickText(tick)
      draw(text, at: CGPoint(x: x, y: plot.maxY + 3), anchorX: tick == xAxis.upper ? 1 : 0.5, anchorY: 0)
    }
    strokeLine(from: CGPoint(x: plot.minX, y: plot.maxY), to: CGPoint(x: plot.maxX, y: plot.maxY), color: Palette.line)

    switch content {
    case .empty: return
    case .measuring: drawCentred("Drawn when the runs end", in: plot)
    case .result(let result):
      func point(_ value: FrameSeries.Point) -> CGPoint {
        CGPoint(x: plot.minX + CGFloat(xAxis.fraction(value.timeS)) * plot.width,
                y: plot.maxY - CGFloat(yAxis.fraction(value.intervalMs)) * plot.height)
      }
      var periodLabel: (text: String, at: CGPoint)?
      if let period = result.periodMs {
        let y = plot.maxY - CGFloat(yAxis.fraction(period)) * plot.height
        strokeLine(from: CGPoint(x: plot.minX, y: y), to: CGPoint(x: plot.maxX, y: y), color: Palette.ink, dash: [4, 3])
        let hz = Int((1_000 / period).rounded())
        periodLabel = ("refresh period \(Format.oneDecimal(period)) ms (\(hz) Hz)", CGPoint(x: plot.minX + 4, y: y + 2))
      }
      let context = UIGraphicsGetCurrentContext()
      context?.saveGState()
      context?.clip(to: plot.insetBy(dx: -1, dy: -2))
      for (series, color) in [(result.native, Palette.host), (result.react, Palette.react)] {
        guard let first = series.first else { continue }
        let path = UIBezierPath()
        path.move(to: point(first))
        for value in series.dropFirst() { path.addLine(to: point(value)) }
        path.lineWidth = 1.5
        path.lineJoinStyle = .round
        resolved(color).setStroke()
        path.stroke()
      }
      // Dot markers on the Nitro UI line, about 24 across the run: they tell the two lines apart where they overlap.
      let stride = max(result.react.count / 24, 1)
      for index in Swift.stride(from: 0, to: result.react.count, by: stride) {
        dot(at: point(result.react[index]), radius: 2.5, color: Palette.react)
      }
      context?.restoreGState()
      // Labels go on top of the lines, each on a plate of the sheet's colour so it reads over them.
      if let periodLabel {
        let size = measure(periodLabel.text, size: 9)
        fillPlate(CGRect(origin: periodLabel.at, size: size))
        draw(periodLabel.text, at: periodLabel.at, anchorY: 0, size: 9, color: Palette.ink)
      }
      // Direct labels at the line ends: native above its end, Nitro UI below its end; when both ends are close (both
      // lines at the refresh period), the Nitro UI label is pushed under the native one so the two never overlap.
      var nativeFrame: CGRect?
      if let last = result.native.last {
        let size = measure("Native list", size: 10, weight: .semibold, mono: false)
        var frame = CGRect(x: plot.maxX - size.width, y: min(point(last).y, plot.maxY) - 6 - size.height,
                           width: size.width, height: size.height)
        frame.origin.y = max(frame.minY, plot.minY - 14)
        fillPlate(frame)
        draw("Native list", at: frame.origin, anchorY: 0, size: 10, weight: .semibold, mono: false, color: Palette.hostDeep)
        nativeFrame = frame
      }
      if let last = result.react.last {
        let size = measure("Nitro UI list", size: 10, weight: .semibold, mono: false)
        var frame = CGRect(x: plot.maxX - size.width, y: min(point(last).y + 6, plot.maxY - size.height),
                           width: size.width, height: size.height)
        if let nativeFrame, frame.insetBy(dx: 0, dy: -2).intersects(nativeFrame) {
          frame.origin.y = nativeFrame.maxY + 2
        }
        fillPlate(frame)
        draw("Nitro UI list", at: frame.origin, anchorY: 0, size: 10, weight: .semibold, mono: false, color: Palette.reactDeep)
      }
    }
  }
}

/// The footprint after each of the 20 cycles, a marker per cycle, library green. The y axis starts at the
/// baseline (the footprint before cycle 1), not at 0, and says so; the baseline is a dashed reference.
@MainActor
final class CycleChartView: ChartCanvas {
  struct Result {
    let baselineMB: Double?
    let footprintsMB: [Double]
  }

  enum Content {
    case empty, measuring
    case result(Result)
  }

  var content = Content.empty {
    didSet { describe(Self.summary(content)) }
  }

  override init(frame: CGRect) {
    super.init(frame: frame)
    describe(Self.summary(content))
  }

  private static func yAxis(_ content: Content) -> ChartAxis {
    guard case .result(let result) = content, let low = (result.footprintsMB + [result.baselineMB].compactMap { $0 }).min(),
          let high = (result.footprintsMB + [result.baselineMB].compactMap { $0 }).max()
    else { return ChartAxis.nice(lower: 0, upper: 4) }
    return ChartAxis.nice(lower: low, upper: high)
  }

  private static func summary(_ content: Content) -> String {
    switch content {
    case .empty: return "empty"
    case .measuring: return "measuring, nothing drawn"
    case .result(let result):
      let axis = yAxis(content)
      var parts = ["\(result.footprintsMB.count) cycles",
                   "y \(Format.oneDecimal(axis.lower)) to \(Format.oneDecimal(axis.upper)) MB, not from 0"]
      if let baseline = result.baselineMB { parts.append("baseline \(Format.oneDecimal(baseline)) MB") }
      return parts.joined(separator: " · ")
    }
  }

  override func draw(_ rect: CGRect) {
    let plot = bounds.inset(by: UIEdgeInsets(top: 18, left: 38, bottom: 18, right: 10))
    guard plot.width > 0, plot.height > 0 else { return }
    let axis = Self.yAxis(content)
    let hasResult: Bool = if case .result = content { true } else { false }
    drawYAxis(axis, in: plot) { hasResult ? Format.oneDecimal($0) : "" }
    let title = hasResult ? "MB · axis starts at \(Format.oneDecimal(axis.lower)) MB, not 0" : "MB · axis starts at the baseline, not 0"
    draw(title, at: CGPoint(x: plot.minX, y: plot.minY - 16), anchorY: 0)
    let count: Int
    if case .result(let result) = content { count = max(result.footprintsMB.count, 2) } else { count = CycleStore.cycles }
    func x(_ cycle: Int) -> CGFloat { plot.minX + CGFloat(cycle - 1) / CGFloat(count - 1) * plot.width }
    for cycle in [1] + Array(Swift.stride(from: 5, through: count, by: 5)) {
      draw(String(cycle), at: CGPoint(x: x(cycle), y: plot.maxY + 3), anchorX: 0.5, anchorY: 0)
    }
    draw("cycle", at: CGPoint(x: plot.minX - 4, y: plot.maxY + 3), anchorX: 1, anchorY: 0)

    switch content {
    case .empty: return
    case .measuring: drawCentred("Drawn when the 20 cycles end", in: plot)
    case .result(let result):
      func y(_ mb: Double) -> CGFloat { plot.maxY - CGFloat(axis.fraction(mb)) * plot.height }
      if let baseline = result.baselineMB {
        strokeLine(from: CGPoint(x: plot.minX, y: y(baseline)), to: CGPoint(x: plot.maxX, y: y(baseline)),
                   color: Palette.muted, dash: [4, 3])
        draw("before cycle 1 · \(Format.oneDecimal(baseline)) MB", at: CGPoint(x: plot.maxX, y: y(baseline) + 2),
             anchorX: 1, anchorY: 0, size: 9)
      }
      let points = result.footprintsMB.enumerated().map { CGPoint(x: x($0.offset + 1), y: y($0.element)) }
      if let first = points.first {
        let path = UIBezierPath()
        path.move(to: first)
        points.dropFirst().forEach(path.addLine(to:))
        path.lineWidth = 2
        path.lineJoinStyle = .round
        resolved(Palette.lib).setStroke()
        path.stroke()
      }
      for point in points { dot(at: point, radius: 3, color: Palette.paper, ring: Palette.lib) }
    }
  }
}

/// Two horizontal stacked bars, cold and warm, on one ms axis from 0. Each segment is the median of its stage
/// (`ShowTime.Breakdown`), in boot order; one dot per sample total above each bar.
@MainActor
final class StageBarsView: ChartCanvas {
  struct Bar {
    let breakdown: ShowTime.Breakdown
    let totals: [Double]
  }

  enum Content {
    case empty
    /// Fewer than 10 cold launches: the cold bar is a dashed track with the count.
    case warmOnly(warm: Bar, coldCount: Int)
    case result(cold: Bar, warm: Bar?)
  }

  var content = Content.empty {
    didSet { describe(Self.summary(content)) }
  }

  static let rowHeight: CGFloat = 56

  override init(frame: CGRect) {
    super.init(frame: frame)
    describe(Self.summary(content))
  }

  static func color(_ segment: ShowTime.Segment) -> UIColor {
    switch segment {
    case .createHermes: Palette.stage1
    case .prepareBytecode: Palette.stage2
    case .evaluate: Palette.stage3
    case .mount: Palette.stage4
    case .other: Palette.hairlineSoft
    case .waitForFrame: Palette.stage5
    }
  }

  private static func bars(_ content: Content) -> (cold: Bar?, warm: Bar?) {
    switch content {
    case .empty: (nil, nil)
    case .warmOnly(let warm, _): (nil, warm)
    case .result(let cold, let warm): (cold, warm)
    }
  }

  private static func axis(_ content: Content) -> ChartAxis {
    let (cold, warm) = bars(content)
    let top = [cold, warm].compactMap { $0 }.flatMap { [$0.breakdown.stackedMs] + $0.totals }.max() ?? 100
    return ChartAxis.nice(lower: 0, upper: top, maxTicks: 6)
  }

  private static func summary(_ content: Content) -> String {
    let (cold, warm) = bars(content)
    func text(_ name: String, _ bar: Bar?) -> String {
      guard let bar, let median = bar.breakdown.totalMedianMs else { return "\(name) none" }
      return "\(name) median \(Format.oneDecimal(median)) ms, n \(bar.breakdown.count)"
    }
    var parts = [text("cold", cold), text("warm", warm)]
    if case .warmOnly(_, let count) = content { parts[0] = "cold pending, \(count) of 10 launches" }
    parts.append("axis 0 to \(tickText(axis(content).upper)) ms")
    return parts.joined(separator: " · ")
  }

  override func draw(_ rect: CGRect) {
    let plot = bounds.inset(by: UIEdgeInsets(top: 0, left: 0, bottom: 18, right: 8))
    guard plot.width > 0, plot.height > 0 else { return }
    let axis = Self.axis(content)
    func x(_ ms: Double) -> CGFloat { plot.minX + CGFloat(axis.fraction(ms)) * plot.width }
    for tick in axis.ticks {
      strokeLine(from: CGPoint(x: x(tick), y: plot.minY), to: CGPoint(x: x(tick), y: plot.maxY), color: Palette.hairline)
      let last = tick == axis.upper
      draw(last ? "\(Self.tickText(tick)) ms" : Self.tickText(tick), at: CGPoint(x: x(tick), y: plot.maxY + 3),
           anchorX: last ? 1 : (tick == axis.lower ? 0 : 0.5), anchorY: 0)
    }
    let (cold, warm) = Self.bars(content)
    let coldPending: Int? = if case .warmOnly(_, let count) = content { count } else { nil }
    drawRow(index: 0, name: "Cold", bar: cold, unit: "launches", pending: coldPending, plot: plot, x: x)
    drawRow(index: 1, name: "Warm", bar: warm, unit: "samples", pending: nil, plot: plot, x: x)
  }

  private func drawRow(index: Int, name: String, bar: Bar?, unit: String, pending: Int?, plot: CGRect, x: (Double) -> CGFloat) {
    let top = plot.minY + CGFloat(index) * Self.rowHeight
    let barRect = CGRect(x: plot.minX, y: top + 32, width: plot.width, height: 16)
    let label = draw(name, at: CGPoint(x: plot.minX, y: top + 2), anchorY: 0, size: 13, weight: .semibold, mono: false,
                     color: Palette.ink)
    if let pending {
      draw("\(pending) of 10 launches recorded", at: CGPoint(x: label.maxX + 8, y: top + 4), anchorY: 0, size: 10, mono: false)
      draw("Close and reopen the app to add one.", at: CGPoint(x: plot.minX, y: top + 19), anchorY: 0, size: 10, mono: false)
      let track = UIBezierPath(roundedRect: barRect, cornerRadius: 3)
      track.lineWidth = 1
      track.setLineDash([4, 3], count: 2, phase: 0)
      resolved(Palette.line).setStroke()
      track.stroke()
      return
    }
    guard let bar, let median = bar.breakdown.totalMedianMs else {
      draw(name == "Warm" ? "No warm samples yet" : "No cold launches yet", at: CGPoint(x: label.maxX + 8, y: top + 4),
           anchorY: 0, size: 10, mono: false)
      return
    }
    let count = bar.breakdown.count
    draw("median of \(count) \(count == 1 ? String(unit.dropLast()) : unit)", at: CGPoint(x: label.maxX + 8, y: top + 4),
         anchorY: 0, size: 10, mono: false)
    draw("\(Format.oneDecimal(median)) ms", at: CGPoint(x: plot.maxX, y: top + 2), anchorX: 1, anchorY: 0, size: 12,
         weight: .medium, color: Palette.ink)
    // One dot per sample total, above the bar.
    for total in bar.totals { dot(at: CGPoint(x: x(total), y: top + 25), radius: 2.5, color: Palette.ink) }
    var start = 0.0
    for part in bar.breakdown.segments {
      let segment = CGRect(x: x(start), y: barRect.minY, width: max(x(start + part.medianMs) - x(start), 0), height: barRect.height)
      resolved(Self.color(part.segment)).setFill()
      UIBezierPath(rect: segment).fill()
      start += part.medianMs
    }
  }
}
