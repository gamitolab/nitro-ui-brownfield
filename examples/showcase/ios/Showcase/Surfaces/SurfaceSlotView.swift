import ShowcaseInstruments
import ShowcaseUI
import UIKit

/// The slot a host screen keeps for one embedded surface (`SurfaceHostView`): the surface's tag and state above,
/// an amber edge around it (solid while live, dashed while mounting or closed), the host-drawn fallback when it
/// fails, and a "Mount again" placeholder once it is closed. A closed host never opens again, so "Mount again"
/// creates a new host.
///
/// The slot passes the host's appearance to the surface and pushes it again with `updateProps` when the trait
/// collection changes (an open surface does not follow a light/dark switch by itself).
@MainActor
final class SurfaceSlotView: UIView {
  let name: String
  private let make: () -> SurfaceHostView
  private let props: () -> SurfaceProps
  private(set) var host: SurfaceHostView?
  private(set) var tracker: SurfaceTracker
  private let surfaceTag: SurfaceTagView
  private let frameView = LayoutReportingView()
  private let edge = CAShapeLayer()
  private let closedView: UIView
  private var mountedNote: String?
  private var noteIsTiming = false
  private var fallbackCause: TagLabel?
  /// Called after every state change of the current host.
  var onState: ((SurfaceState) -> Void)?
  /// Called when "Retry" is tapped on the fallback, before `retry()`; the screen clears what made it fail.
  var onRetry: (() -> Void)?

  /// - Parameters:
  ///   - make: creates a new host with the current props (called again by "Mount again").
  ///   - props: the current props, for `updateProps` when the appearance changes.
  ///   - height: the surface's height; nil lets the screen size the slot.
  ///   - showsTag: false when the screen draws its own header for the surface (Compare's list column).
  init(name: String, height: CGFloat?, showsTag: Bool = true, make: @escaping () -> SurfaceHostView, props: @escaping () -> SurfaceProps) {
    self.name = name
    self.make = make
    self.props = props
    tracker = SurfaceTracker(name: name)
    surfaceTag = SurfaceTagView(name: name)
    let mono = makeLabel("closed · host released", font: Typography.micro, color: Palette.muted)
    var mountAgain: (() -> Void)?
    let button = makeButton("Mount again", style: .primary) { mountAgain?() }
    closedView = vstack([mono, button], spacing: Metrics.space2, alignment: .center)
    super.init(frame: .zero)
    mountAgain = { [weak self] in self?.mount() }
    accessibilityIdentifier = "slot.\(name)"

    frameView.layer.cornerRadius = Metrics.radiusControl
    frameView.clipsToBounds = true
    frameView.backgroundColor = Palette.paper
    edge.fillColor = UIColor.clear.cgColor
    edge.lineWidth = Metrics.borderPlate
    frameView.onLayout = { [weak self] in self?.updateEdge() }

    closedView.isHidden = true
    let column = vstack([surfaceTag, frameView], spacing: Metrics.space2)
    column.translatesAutoresizingMaskIntoConstraints = false
    addSubview(column)
    closedView.translatesAutoresizingMaskIntoConstraints = false
    frameView.addSubview(closedView)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: topAnchor),
      column.bottomAnchor.constraint(equalTo: bottomAnchor),
      column.leadingAnchor.constraint(equalTo: leadingAnchor),
      column.trailingAnchor.constraint(equalTo: trailingAnchor),
      closedView.centerXAnchor.constraint(equalTo: frameView.centerXAnchor),
      closedView.centerYAnchor.constraint(equalTo: frameView.centerYAnchor),
    ])
    if let height { frameView.heightAnchor.constraint(equalToConstant: height).isActive = true }
    surfaceTag.isHidden = !showsTag
    mount()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  /// Creates a new host and puts it in the slot. It mounts once it is in a window and has a size.
  func mount() {
    host?.removeFromSuperview()
    let tracker = SurfaceTracker(name: name)
    tracker.onState = { [weak self] state in self?.stateChanged(state) }
    tracker.onSample = { [weak self] sample in
      self?.mountedNote = "mounted in \(Format.mountTime(sample.totalMs))"
      self?.noteIsTiming = true
      self?.refresh()
    }
    self.tracker = tracker
    mountedNote = nil
    noteIsTiming = false
    tracker.willCreateHost()
    let host = make()
    tracker.attach(host)
    host.fallbackView = makeFallback()
    host.translatesAutoresizingMaskIntoConstraints = false
    frameView.insertSubview(host, at: 0)
    NSLayoutConstraint.activate([
      host.topAnchor.constraint(equalTo: frameView.topAnchor, constant: Metrics.borderPlate),
      host.bottomAnchor.constraint(equalTo: frameView.bottomAnchor, constant: -Metrics.borderPlate),
      host.leadingAnchor.constraint(equalTo: frameView.leadingAnchor, constant: Metrics.borderPlate),
      host.trailingAnchor.constraint(equalTo: frameView.trailingAnchor, constant: -Metrics.borderPlate),
    ])
    self.host = host
    closedView.isHidden = true
    refresh()
  }

  /// Closes the surface and releases the host view; the slot shows "Mount again".
  func close() {
    host?.close()
    host?.removeFromSuperview()
    host = nil
    SurfaceRegistry.shared.sweep()
    closedView.isHidden = false
    refresh()
  }

  /// Replaces the surface's props; it stays live and renders again.
  func update(_ props: SurfaceProps) {
    try? host?.updateProps(props)
  }

  /// A note under the tag in place of the mount time, for example "props updated, no remount".
  func setNote(_ note: String?) {
    mountedNote = note
    noteIsTiming = false
    refresh()
  }

  var state: SurfaceState { host?.state ?? .closed }

  private func stateChanged(_ state: SurfaceState) {
    refresh()
    onState?(state)
  }

  private func refresh() {
    let state = self.state
    var note = mountedNote
    var measured = noteIsTiming
    if case .failed(let failure) = state {
      measured = false
      note = "cause \(Self.cause(failure))"
      fallbackCause?.text = Self.cause(failure)
    }
    if host == nil { note = "host released"; measured = false }
    surfaceTag.show(state, note: note, measured: measured)
    setNeedsLayout()
  }

  /// The failure cause in its documented serialized form, for example "render-exception".
  static func cause(_ failure: SurfaceFailure) -> String { failure.cause.stringValue }

  /// The fallback the host shows while the surface is failed: drawn by the host, not by React.
  private func makeFallback() -> UIView {
    let icon = UIImageView(image: UIImage(systemName: "exclamationmark.triangle.fill"))
    icon.tintColor = Palette.risk
    let title = hstack([icon, makeLabel("\(name) failed", font: Typography.heading, color: Palette.riskDeep)])
    let causeTag = TagLabel("renderException", tone: .risk)
    fallbackCause = causeTag
    let causeLabel = makeLabel("cause", font: Typography.caption, color: Palette.muted, lines: 1)
    causeLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
    let cause = hstack([causeLabel, causeTag])
    let retry = makeButton("Retry", style: .secondary) { [weak self] in
      self?.onRetry?()
      self?.host?.retry()
    }
    let column = vstack([title, cause, hstack([retry, makeLabel("Drawn by the host, not by React.", font: Typography.caption, color: Palette.muted, lines: 2)])],
                        spacing: Metrics.space2, alignment: .leading)
    let plate = UIView()
    plate.backgroundColor = Palette.riskFill
    column.translatesAutoresizingMaskIntoConstraints = false
    plate.addSubview(column)
    NSLayoutConstraint.activate([
      column.leadingAnchor.constraint(equalTo: plate.leadingAnchor, constant: Metrics.space4),
      column.trailingAnchor.constraint(lessThanOrEqualTo: plate.trailingAnchor, constant: -Metrics.space4),
      column.centerYAnchor.constraint(equalTo: plate.centerYAnchor),
    ])
    plate.accessibilityIdentifier = "slot.\(name).fallback"
    return plate
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    updateEdge()
  }

  /// The edge is drawn from the frame view's bounds. The frame view sits inside a stack view, so its new size after a
  /// rotation or a tab bar change is only known in its own layout pass, after this view's: it calls this again then.
  private func updateEdge() {
    let state = self.state
    let inset = Metrics.borderPlate / 2
    edge.frame = frameView.bounds
    edge.path = UIBezierPath(roundedRect: frameView.bounds.insetBy(dx: inset, dy: inset), cornerRadius: Metrics.radiusControl).cgPath
    if edge.superlayer == nil { frameView.layer.addSublayer(edge) }
    switch state {
    case .live:
      edge.strokeColor = Palette.react.resolvedColor(with: traitCollection).cgColor
      edge.lineDashPattern = nil
    case .failed:
      edge.strokeColor = Palette.risk.resolvedColor(with: traitCollection).cgColor
      edge.lineDashPattern = nil
    case .closed, .suspended:
      edge.strokeColor = Palette.line.resolvedColor(with: traitCollection).cgColor
      edge.lineDashPattern = [6, 4]
    case .described, .mounting:
      edge.strokeColor = Palette.react.resolvedColor(with: traitCollection).cgColor
      edge.lineDashPattern = [6, 4]
    }
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    guard traitCollection.userInterfaceStyle != previousTraitCollection?.userInterfaceStyle else { return }
    update(props())  // The surface does not follow the switch by itself.
    setNeedsLayout()
  }
}

/// A plain view that reports each layout pass, so the slot can redraw its edge from the final bounds.
private final class LayoutReportingView: UIView {
  var onLayout: (() -> Void)?

  override func layoutSubviews() {
    super.layoutSubviews()
    onLayout?()
  }
}
