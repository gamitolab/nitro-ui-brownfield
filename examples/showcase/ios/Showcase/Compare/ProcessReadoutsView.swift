import QuartzCore
import ShowcaseInstruments
import UIKit

/// The whole-process readouts of Compare: frame rate, frame interval and dropped frames
/// over the last second, and the footprint. Plain text, refreshed at 2 Hz, from the
/// main-thread `FrameRecorder` and `MemorySampler`, with the maths of `ShowcaseInstruments`.
///
/// Frame interval is the median of the intervals in the last 1,000 ms. A readout says "Measuring" while the recorder
/// runs but has no interval in that second yet, and "No data yet" while it is not recording or a source returns
/// nothing.
@MainActor
final class ProcessReadoutsView: UIView {
  private let frames = FrameRecorder()
  private var timer: Timer?
  private let fps = ReadoutView(key: "fps", label: "Frame rate", unit: "fps", scope: "whole process · last 1 s")
  private let interval = ReadoutView(key: "interval", label: "Frame interval", unit: "ms", scope: "whole process · last 1 s")
  private let dropped = ReadoutView(key: "dropped", label: "Dropped frames", unit: "frames", scope: "whole process · last 1 s")
  private let memory = ReadoutView(key: "memory", label: "Memory", unit: "MB", scope: "whole process")
  private var rows: [UIStackView] = []
  private var caption: UILabel!

  /// Strip: two by two with the caption (portrait, the tablet panel). Gutter: one column, no caption, for the narrow
  /// gutter between the lists in landscape.
  enum Layout { case strip, gutter }

  override init(frame: CGRect) {
    super.init(frame: frame)
    accessibilityIdentifier = "compare.readouts"
    backgroundColor = Palette.paper
    layer.cornerRadius = Metrics.radiusControl
    layer.borderWidth = 1
    let top = hstack([fps, interval], spacing: Metrics.space2, alignment: .top)
    let bottom = hstack([dropped, memory], spacing: Metrics.space2, alignment: .top)
    [top, bottom].forEach { $0.distribution = .fillEqually }
    rows = [top, bottom]
    let caption = makeLabel("Both lists share one thread, so these are for the app, not for a side.",
                            font: Typography.caption, color: Palette.muted)
    caption.accessibilityIdentifier = "compare.readouts.caption"
    self.caption = caption
    let column = vstack([top, bottom, caption], spacing: 6)
    column.translatesAutoresizingMaskIntoConstraints = false
    addSubview(column)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: topAnchor, constant: Metrics.space2),
      column.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -Metrics.space2),
      column.leadingAnchor.constraint(equalTo: leadingAnchor, constant: Metrics.space3),
      column.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -Metrics.space3),
    ])
    refresh()
    refreshEdge()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func set(layout: Layout) {
    for row in rows {
      row.axis = layout == .strip ? .horizontal : .vertical
      row.distribution = layout == .strip ? .fillEqually : .fill
    }
    caption.isHidden = layout == .gutter
    for readout in [fps, interval, dropped, memory] { readout.arrangedSubviews.last?.isHidden = layout == .gutter }
    accessibilityValue = layout == .strip ? "strip" : "gutter"
  }

  /// Starts recording and the 2 Hz refresh; the timer runs in `.common` mode so it keeps going during a scroll.
  func start() {
    guard timer == nil else { return }
    frames.start()
    let timer = Timer(timeInterval: 0.5, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.refresh() }
    }
    RunLoop.main.add(timer, forMode: .common)
    self.timer = timer
    refresh()
  }

  func stop() {
    timer?.invalidate()
    timer = nil
    frames.stop()
    frames.reset()
    refresh()
  }

  private func refresh() {
    if frames.isRunning {
      let nowMs = CACurrentMediaTime() * 1000
      let recorded = frames.snapshot()
      let recent = recorded.timestampsMs.indices.filter { recorded.timestampsMs[$0] > nowMs - 1000 }
      let stats = FrameStats.compute(timestampsMs: recent.map { recorded.timestampsMs[$0] },
                                     periodsMs: recent.map { recorded.periodsMs[$0] })
      if stats.intervals == 0 {
        [fps, interval, dropped].forEach { $0.showMeasuring() }
      } else {
        fps.show(String(FrameStats.frameRate(timestampsMs: recorded.timestampsMs, nowMs: nowMs)))
        interval.show(stats.p50Ms.map(Format.oneDecimal))
        dropped.show(String(stats.droppedFrames))
      }
    } else {
      [fps, interval, dropped].forEach { $0.show(nil) }
    }
    memory.show(MemorySampler.footprintBytes().map { Format.oneDecimal(MemoryMath.megabytes(Double($0))) })
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    refreshEdge()
  }

  private func refreshEdge() { layer.borderColor = Palette.hairline.resolvedColor(with: traitCollection).cgColor }
}

/// One readout (`P-readout`, small): a label, the value in mono with its unit, and its scope.
@MainActor
final class ReadoutView: UIStackView {
  private let value = makeLabel(font: Typography.number, lines: 1)
  private let unit: String

  init(key: String, label: String, unit: String, scope: String) {
    self.unit = unit
    super.init(frame: .zero)
    axis = .vertical
    spacing = 0
    alignment = .leading
    value.adjustsFontSizeToFitWidth = true
    value.minimumScaleFactor = 0.6
    value.accessibilityIdentifier = "compare.readout.\(key)"
    addArrangedSubview(makeLabel(label, font: Typography.caption, color: Palette.muted, lines: 1))
    addArrangedSubview(value)
    addArrangedSubview(makeLabel(scope, font: Typography.micro, color: Palette.muted, lines: 1))
    accessibilityIdentifier = "compare.readout.\(key).box"
  }

  @available(*, unavailable)
  required init(coder: NSCoder) { fatalError("init(coder:) is not used") }

  /// A value, or "No data yet" for nil.
  func show(_ text: String?) {
    guard let text else { return showStatus("No data yet") }
    let attributed = NSMutableAttributedString(string: text, attributes: [.font: Typography.number, .foregroundColor: Palette.ink])
    attributed.append(NSAttributedString(string: " \(unit)", attributes: [.font: Typography.numberSmall, .foregroundColor: Palette.muted]))
    value.attributedText = attributed
    value.accessibilityValue = "\(text) \(unit)"
  }

  func showMeasuring() { showStatus("Measuring") }

  private func showStatus(_ status: String) {
    value.attributedText = NSAttributedString(string: status, attributes: [.font: Typography.callout, .foregroundColor: Palette.muted])
    value.accessibilityValue = status
  }
}
