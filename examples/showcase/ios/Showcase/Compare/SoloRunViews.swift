import ShowcaseInstruments
import UIKit

/// The progress block of a solo run: the run and its side, "Stop", the progress with "x.x s of y s",
/// what is recorded and the instruction for the list. Updated at most twice a second, never per frame.
@MainActor
final class RunProgressView: UIView {
  private let swatch = UIView()
  private let heading = makeLabel(font: Typography.heading, lines: 1)
  private let bar = UIProgressView(progressViewStyle: .default)
  private let time = makeLabel(font: UIFont.monospacedSystemFont(ofSize: 13, weight: .regular), color: Palette.muted, lines: 1)
  private let instruction = makeLabel(font: UIFont.systemFont(ofSize: 13, weight: .semibold))
  private let unsupported = makeLabel(ScrollLink.unsupportedLookupLine, font: Typography.micro, color: Palette.muted)
  private var shownTenths = -1
  /// Computes the accessibility value when it is read (the device pass), never per frame.
  var probe: (() -> String)?

  override var accessibilityValue: String? {
    get { probe?() }
    set {}
  }

  init(onStop: @escaping @MainActor () -> Void) {
    super.init(frame: .zero)
    accessibilityIdentifier = "solo.progress"
    backgroundColor = Palette.paper
    swatch.layer.cornerRadius = 3
    swatch.layer.borderWidth = 1.5
    swatch.widthAnchor.constraint(equalToConstant: 12).isActive = true
    swatch.heightAnchor.constraint(equalToConstant: 12).isActive = true
    heading.accessibilityIdentifier = "solo.progress.heading"
    heading.lineBreakMode = .byTruncatingTail
    heading.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    let stop = makeButton("Stop", style: .secondary, action: onStop)
    stop.accessibilityIdentifier = "solo.stop"
    bar.progressTintColor = Palette.host
    bar.trackTintColor = Palette.hairline
    bar.accessibilityIdentifier = "solo.progress.bar"
    time.accessibilityIdentifier = "solo.progress.time"
    instruction.accessibilityIdentifier = "solo.progress.instruction"
    unsupported.accessibilityIdentifier = "solo.unsupportedLookup"
    let recording = makeLabel("Recording frame interval and memory", font: Typography.caption, color: Palette.muted)
    let column = vstack([
      hstack([swatch, heading, stop], spacing: 10),
      unsupported,
      vstack([bar, time], spacing: 4),
      vstack([recording, instruction], spacing: 0),
    ], spacing: Metrics.space2)
    column.translatesAutoresizingMaskIntoConstraints = false
    addSubview(column)
    let rule = UIView()
    rule.backgroundColor = Palette.hairline
    rule.translatesAutoresizingMaskIntoConstraints = false
    addSubview(rule)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: topAnchor, constant: Metrics.space3),
      column.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -Metrics.space3),
      column.leadingAnchor.constraint(equalTo: leadingAnchor, constant: Metrics.space4),
      column.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -Metrics.space4),
      rule.leadingAnchor.constraint(equalTo: leadingAnchor),
      rule.trailingAnchor.constraint(equalTo: trailingAnchor),
      rule.bottomAnchor.constraint(equalTo: bottomAnchor),
      rule.heightAnchor.constraint(equalToConstant: 1),
    ])
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  /// A new run: its number, side and the instruction (scripted or by hand).
  func show(run: Int, side: SoloRunStore.Side, lengthS: Double, manual: Bool, unsupportedLookup: Bool) {
    let react = side == .react
    heading.text = "Run \(run) of 6 · \(react ? "Nitro UI list" : "Native list")"
    swatch.backgroundColor = react ? Palette.reactFill : Palette.hostFill
    swatch.layer.borderColor = (react ? Palette.reactDeep : Palette.hostDeep).resolvedColor(with: traitCollection).cgColor
    instruction.text = manual
      ? "The scripted scroll needs the list's scroll view, which this build cannot reach. Scroll this list by hand until the run ends."
      : "Do not touch the list"
    instruction.font = manual ? Typography.caption : UIFont.systemFont(ofSize: 13, weight: .semibold)
    instruction.textColor = manual ? Palette.riskDeep : Palette.ink
    unsupported.isHidden = !unsupportedLookup
    shownTenths = -1
    progress(elapsedS: 0, lengthS: lengthS)
  }

  /// The elapsed time; the text changes only when its first decimal does, and the caller calls this at 2 Hz at most.
  func progress(elapsedS: Double, lengthS: Double) {
    let elapsed = min(max(elapsedS, 0), lengthS)
    let tenths = Int((elapsed * 10).rounded(.down))
    guard tenths != shownTenths else { return }
    shownTenths = tenths
    bar.progress = Float(lengthS > 0 ? elapsed / lengthS : 0)
    time.text = "\(Format.oneDecimal(Double(tenths) / 10)) s of \(Self.seconds(lengthS)) s"
  }

  /// "10" for whole seconds, else one decimal.
  static func seconds(_ value: Double) -> String {
    value == value.rounded() ? String(Int(value)) : Format.oneDecimal(value)
  }
}

/// A horizontal meter: a hairline track and a fill in an ownership tone, 0...1.
@MainActor
final class MeterView: UIView {
  private let fill = UIView()
  private var fraction: CGFloat = 0

  init(tone: UIColor) {
    super.init(frame: .zero)
    backgroundColor = Palette.hairline
    layer.cornerRadius = 2
    clipsToBounds = true
    fill.backgroundColor = tone
    addSubview(fill)
    heightAnchor.constraint(equalToConstant: 4).isActive = true
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func set(_ value: Double) {
    fraction = CGFloat(min(max(value, 0), 1))
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    fill.frame = CGRect(x: 0, y: 0, width: bounds.width * fraction, height: bounds.height)
  }
}

/// The per-side table of the solo runs (the design, full): p50, p90, p99 and max of the frame interval in ms
/// with bars from 0 to 20 ms, and dropped frames "N of M" with the share as the bar.
@MainActor
final class PercentileTableView: UIView {
  static let barMaxMs = 20.0

  private let identifier: String

  /// `identifier` prefixes the cells' identifiers: "solo.table" on the solo result, the chart's own in Charts.
  init(native: PooledFrameStats, react: PooledFrameStats, identifier: String = "solo.table") {
    self.identifier = identifier
    super.init(frame: .zero)
    accessibilityIdentifier = identifier
    var rows: [UIView] = [row(label: nil, native: TagLabel("native list", tone: .host), react: TagLabel("Nitro UI list", tone: .react), height: 32)]
    let percentiles: [(String, KeyPath<PooledFrameStats, Double?>)] = [("p50", \.p50Ms), ("p90", \.p90Ms), ("p99", \.p99Ms), ("max", \.maxMs)]
    for (label, path) in percentiles {
      rows.append(row(
        label: label,
        native: cell(key: "\(label).native", value: native[keyPath: path].map(Format.oneDecimal), unit: "ms",
                     bar: (native[keyPath: path] ?? 0) / Self.barMaxMs, tone: Palette.host),
        react: cell(key: "\(label).react", value: react[keyPath: path].map(Format.oneDecimal), unit: "ms",
                    bar: (react[keyPath: path] ?? 0) / Self.barMaxMs, tone: Palette.react),
        height: 52))
    }
    rows.append(row(
      label: "Dropped frames",
      native: cell(key: "dropped.native", value: String(native.droppedFrames), unit: "of \(CompareSettings.itemsText(native.frames))",
                   bar: native.droppedShareOfFrames ?? 0, tone: Palette.host),
      react: cell(key: "dropped.react", value: String(react.droppedFrames), unit: "of \(CompareSettings.itemsText(react.frames))",
                  bar: react.droppedShareOfFrames ?? 0, tone: Palette.react),
      height: 52))
    let caption = makeLabel("Bars: 0 to 20 ms for the intervals; dropped frames as a share of the frames recorded on each side.",
                            font: UIFont.systemFont(ofSize: 12), color: Palette.muted)
    let column = vstack(rows + [caption], spacing: 0)
    column.setCustomSpacing(Metrics.space2, after: rows[rows.count - 1])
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

  private func row(label: String?, native: UIView, react: UIView, height: CGFloat) -> UIView {
    let name = makeLabel(label ?? "", font: UIFont.monospacedSystemFont(ofSize: 12, weight: .medium), color: Palette.muted, lines: 2)
    name.widthAnchor.constraint(equalToConstant: 62).isActive = true
    let left = UIView()
    let right = UIView()
    for (holder, content) in [(left, native), (right, react)] {
      content.translatesAutoresizingMaskIntoConstraints = false
      holder.addSubview(content)
      NSLayoutConstraint.activate([
        content.leadingAnchor.constraint(equalTo: holder.leadingAnchor),
        content.centerYAnchor.constraint(equalTo: holder.centerYAnchor),
        content.trailingAnchor.constraint(lessThanOrEqualTo: holder.trailingAnchor),
      ])
      if content is UIStackView { content.trailingAnchor.constraint(equalTo: holder.trailingAnchor).isActive = true }
    }
    let line = UIStackView(arrangedSubviews: [name, left, right])
    line.spacing = Metrics.space2
    line.alignment = .fill
    left.widthAnchor.constraint(equalTo: right.widthAnchor).isActive = true
    line.heightAnchor.constraint(equalToConstant: height).isActive = true
    let rule = UIView()
    rule.backgroundColor = label == nil ? Palette.line : Palette.hairline
    rule.heightAnchor.constraint(equalToConstant: 1).isActive = true
    return vstack([line, rule], spacing: 0)
  }

  private func cell(key: String, value: String?, unit: String, bar: Double, tone: UIColor) -> UIView {
    let text = NSMutableAttributedString(
      string: value ?? "No data", attributes: [.font: UIFont.monospacedSystemFont(ofSize: 15, weight: .medium), .foregroundColor: Palette.ink])
    if value != nil {
      text.append(NSAttributedString(
        string: " \(unit)", attributes: [.font: UIFont.monospacedSystemFont(ofSize: 13, weight: .regular), .foregroundColor: Palette.muted]))
    }
    let label = makeLabel(lines: 1)
    label.attributedText = text
    label.adjustsFontSizeToFitWidth = true
    label.minimumScaleFactor = 0.7
    label.accessibilityIdentifier = "\(identifier).\(key)"
    label.accessibilityValue = value.map { "\($0) \(unit)" } ?? "No data"
    let meter = MeterView(tone: tone)
    meter.set(bar)
    return vstack([label, meter], spacing: 4)
  }
}
