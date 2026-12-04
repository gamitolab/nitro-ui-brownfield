import ShowcaseUI
import UIKit

// Small native building blocks of the Surfaces and Interplay screens, drawn with the Nuib tokens.

func makeLabel(_ text: String = "", font: UIFont = Typography.body, color: UIColor = Palette.ink, lines: Int = 0) -> UILabel {
  let label = UILabel()
  label.text = text
  label.font = font
  label.textColor = color
  label.numberOfLines = lines
  label.adjustsFontForContentSizeCategory = true
  return label
}

func vstack(_ views: [UIView], spacing: CGFloat = Metrics.space3, alignment: UIStackView.Alignment = .fill) -> UIStackView {
  let stack = UIStackView(arrangedSubviews: views)
  stack.axis = .vertical
  stack.spacing = spacing
  stack.alignment = alignment
  return stack
}

/// A horizontal stack that does not fill its height holds it only at a very low priority, so any other weak constraint
/// can stretch it. This pulls its height down to its tallest view at just below the default compression resistance.
func hugHeight(_ stack: UIStackView) {
  guard stack.axis == .horizontal, stack.alignment != .fill else { return }
  let hug = stack.heightAnchor.constraint(equalToConstant: 0)
  hug.priority = UILayoutPriority(749)
  hug.isActive = true
}

func hstack(_ views: [UIView], spacing: CGFloat = Metrics.space2, alignment: UIStackView.Alignment = .center) -> UIStackView {
  let stack = UIStackView(arrangedSubviews: views)
  stack.axis = .horizontal
  stack.spacing = spacing
  stack.alignment = alignment
  hugHeight(stack)
  return stack
}

/// A rounded tag: filled or outlined, in one of the ownership tones.
final class TagLabel: UIView {
  enum Tone { case host, react, lib, runtime, risk, ink, muted }
  private let label = makeLabel(font: Typography.micro, lines: 1)
  private var tone: Tone
  private var filled: Bool

  init(_ text: String, tone: Tone, filled: Bool = true) {
    self.tone = tone
    self.filled = filled
    super.init(frame: .zero)
    label.text = text
    label.translatesAutoresizingMaskIntoConstraints = false
    addSubview(label)
    NSLayoutConstraint.activate([
      label.topAnchor.constraint(equalTo: topAnchor, constant: 3),
      label.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -3),
      label.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 8),
      label.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -8),
    ])
    layer.cornerRadius = 6
    layer.borderWidth = 1
    // The view has no intrinsic size of its own: its label's hugging is what keeps a stack view from stretching it.
    label.setContentHuggingPriority(.required, for: .horizontal)
    label.setContentCompressionResistancePriority(.required, for: .horizontal)
    setContentHuggingPriority(.required, for: .horizontal)
    setContentCompressionResistancePriority(.required, for: .horizontal)
    apply()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  var text: String? {
    get { label.text }
    set { label.text = newValue }
  }

  func set(tone: Tone, filled: Bool) {
    self.tone = tone
    self.filled = filled
    apply()
  }

  private func apply() {
    let (fill, deep): (UIColor, UIColor) =
      switch tone {
      case .host: (Palette.hostFill, Palette.hostDeep)
      case .react: (Palette.reactFill, Palette.reactDeep)
      case .lib: (Palette.libFill, Palette.libDeep)
      case .runtime: (Palette.rtFill, Palette.rtDeep)
      case .risk: (Palette.risk, Palette.on)
      case .ink: (Palette.ink, Palette.on)
      case .muted: (Palette.paper, Palette.muted)
      }
    backgroundColor = filled ? fill : .clear
    label.textColor = filled ? deep : (tone == .risk ? Palette.risk : deep)
    layer.borderColor = (filled ? fill : (tone == .muted ? Palette.hairline : deep)).resolvedColor(with: traitCollection).cgColor
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    apply()
  }
}

/// The app's buttons: primary (host blue), secondary (outlined) and ghost (text only).
enum ButtonStyle { case primary, secondary, ghost }

@MainActor func makeButton(_ title: String, style: ButtonStyle, wide: Bool = false, action: @escaping @MainActor () -> Void) -> UIButton {
  var configuration: UIButton.Configuration =
    switch style {
    case .primary: .filled()
    case .secondary: .bordered()
    case .ghost: .plain()
    }
  configuration.title = title
  configuration.cornerStyle = .medium
  configuration.baseBackgroundColor = style == .primary ? Palette.host : Palette.paper
  configuration.baseForegroundColor = style == .primary ? Palette.on : Palette.hostDeep
  configuration.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
    var attributes = attributes
    attributes.font = UIFont.systemFont(ofSize: 15, weight: .semibold)
    return attributes
  }
  let button = UIButton(configuration: configuration, primaryAction: UIAction { _ in action() })
  if style == .secondary {
    button.layer.cornerRadius = Metrics.radiusControl
    button.layer.borderWidth = 1
    button.layer.borderColor = Palette.hairline.cgColor
  }
  if wide { button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true }
  return button
}

/// A rounded plate: a fill, an optional edge, padding around one content view.
final class PlateView: UIView {
  let content: UIView
  private let edge: UIColor?

  init(content: UIView, fill: UIColor, edge: UIColor? = nil, padding: CGFloat = Metrics.space4) {
    self.content = content
    self.edge = edge
    super.init(frame: .zero)
    backgroundColor = fill
    layer.cornerRadius = Metrics.radiusPlate
    layer.borderWidth = edge == nil ? 0 : Metrics.borderPlate
    content.translatesAutoresizingMaskIntoConstraints = false
    addSubview(content)
    NSLayoutConstraint.activate([
      content.topAnchor.constraint(equalTo: topAnchor, constant: padding),
      content.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -padding),
      content.leadingAnchor.constraint(equalTo: leadingAnchor, constant: padding),
      content.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -padding),
    ])
    refreshEdge()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    refreshEdge()
  }

  private func refreshEdge() { layer.borderColor = edge?.resolvedColor(with: traitCollection).cgColor }
}

/// A callout: a lib-green plate with a title and a line.
func makeCallout(title: String, text: String) -> PlateView {
  let body = vstack([makeLabel(title, font: Typography.heading, color: Palette.libDeep),
                     makeLabel(text, font: Typography.callout, color: Palette.ink)], spacing: 4)
  return PlateView(content: body, fill: Palette.libFill, edge: Palette.lib)
}

/// A callout in an ownership tone (risk, react, lib), with an optional title.
@MainActor func makeToneCallout(title: String?, text: String, tone: TagLabel.Tone) -> PlateView {
  let (fill, edge, deep): (UIColor, UIColor, UIColor) =
    switch tone {
    case .risk: (Palette.riskFill, Palette.risk, Palette.riskDeep)
    case .react: (Palette.reactFill, Palette.react, Palette.reactDeep)
    case .host: (Palette.hostFill, Palette.host, Palette.hostDeep)
    case .runtime: (Palette.rtFill, Palette.rt, Palette.rtDeep)
    case .lib, .ink, .muted: (Palette.libFill, Palette.lib, Palette.libDeep)
    }
  var views: [UIView] = []
  if let title { views.append(makeLabel(title, font: Typography.heading, color: deep)) }
  views.append(makeLabel(text, font: Typography.callout, color: Palette.ink))
  return PlateView(content: vstack(views, spacing: 4), fill: fill, edge: edge, padding: Metrics.space3)
}

/// A banner over a host screen after a surface closed.
@MainActor func makeBanner(_ text: String, action: (title: String, run: @MainActor () -> Void)? = nil) -> PlateView {
  let icon = UIImageView(image: UIImage(systemName: "checkmark.circle.fill"))
  icon.tintColor = Palette.host
  var views: [UIView] = [icon, makeLabel(text, font: Typography.callout, color: Palette.hostDeep)]
  if let action { views.append(makeButton(action.title, style: .ghost, action: action.run)) }
  let row = hstack(views)
  return PlateView(content: row, fill: Palette.hostFill, edge: Palette.host, padding: Metrics.space3)
}

/// The five lifecycle states, the current one filled (red when failed).
final class StateRowView: UIStackView {
  private static let names = ["described", "mounting", "live", "failed", "closed"]
  private let tags = names.map { TagLabel($0, tone: .muted, filled: false) }

  init() {
    super.init(frame: .zero)
    axis = .horizontal
    spacing = 4
    tags.forEach(addArrangedSubview)
    accessibilityIdentifier = "stateRow"
    show(.described)
  }

  @available(*, unavailable)
  required init(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func show(_ state: SurfaceState) {
    let current: String =
      switch state {
      case .described: "described"
      case .mounting: "mounting"
      case .live: "live"
      case .failed: "failed"
      case .closed, .suspended: "closed"
      }
    for (name, tag) in zip(Self.names, tags) {
      if name == current { tag.set(tone: name == "failed" ? .risk : .ink, filled: true) } else { tag.set(tone: .muted, filled: false) }
    }
    accessibilityValue = current
  }
}

/// A surface's name (amber tag), its state (pill) and a timing or note in mono.
final class SurfaceTagView: UIStackView {
  private let stateTag = TagLabel("described", tone: .ink)
  private let note = makeLabel(font: Typography.micro, color: Palette.muted, lines: 1)

  init(name: String) {
    super.init(frame: .zero)
    axis = .horizontal
    spacing = 4
    alignment = .center
    let nameTag = TagLabel(name, tone: .react)
    for tag in [nameTag, stateTag] {
      tag.setContentHuggingPriority(.required, for: .horizontal)
      tag.setContentCompressionResistancePriority(.required, for: .horizontal)
    }
    note.setContentHuggingPriority(.defaultLow, for: .horizontal)
    note.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    addArrangedSubview(nameTag)
    addArrangedSubview(stateTag)
    addArrangedSubview(note)
    hugHeight(self)
  }

  @available(*, unavailable)
  required init(coder: NSCoder) { fatalError("init(coder:) is not used") }

  /// `measured` says the note is a measured time ("mounted in …"). The Not representative rule: from Debug, a simulator
  /// or an emulator it is stamped, in the risk colour: "220.9 ms · Not representative" (the state pill reads "live").
  func show(_ state: SurfaceState, note text: String?, measured: Bool = false) {
    stateTag.text = SurfaceTracker.describe(state)
    if case .failed = state { stateTag.set(tone: .risk, filled: true) } else { stateTag.set(tone: .ink, filled: true) }
    if let text, measured, !ConditionsProbe.current().isRepresentative {
      note.text = "\(text.replacingOccurrences(of: "mounted in ", with: "")) · Not representative"
      note.textColor = Palette.risk
      note.accessibilityIdentifier = "surfaceTag.stamped"
    } else {
      note.text = text
      note.textColor = Palette.muted
      note.accessibilityIdentifier = nil
    }
  }
}

/// The ink plate at the top of the Surfaces screens: live surfaces counted by the host, and the runtime's state.
final class StatStripView: UIView {
  private let liveValue = makeLabel("0", font: Typography.number, color: Palette.on, lines: 1)
  private let runtimeTag = TagLabel("not started", tone: .runtime)

  init(extra: String? = nil) {
    super.init(frame: .zero)
    backgroundColor = Palette.ink
    layer.cornerRadius = Metrics.radiusPlate
    accessibilityIdentifier = "statStrip"
    liveValue.accessibilityIdentifier = "statStrip.live"
    let live = vstack([makeLabel("Live surfaces", font: Typography.caption, color: Palette.on), liveValue,
                       makeLabel("counted by the host", font: Typography.micro, color: Palette.line)], spacing: 2)
    var runtimeViews: [UIView] = [makeLabel("Runtime", font: Typography.caption, color: Palette.line), runtimeTag]
    if let extra { runtimeViews.append(TagLabel(extra, tone: .runtime, filled: false)) }
    let runtime = vstack(runtimeViews, spacing: 4, alignment: .leading)
    let row = hstack([live, UIView(), runtime], alignment: .top)
    row.translatesAutoresizingMaskIntoConstraints = false
    addSubview(row)
    NSLayoutConstraint.activate([
      row.topAnchor.constraint(equalTo: topAnchor, constant: Metrics.space4),
      row.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -Metrics.space4),
      row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: Metrics.space4),
      row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -Metrics.space4),
    ])
    SurfaceRegistry.shared.observe(owner: self) { [weak self] in self?.refresh() }
    refresh()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func refresh() {
    liveValue.text = String(SurfaceRegistry.shared.live.count)
    runtimeTag.text = Self.describe(BrownfieldRuntime.shared.state)
  }

  static func describe(_ state: RuntimeState) -> String {
    switch state {
    case .notStarted: "not started"
    case .booting: "booting"
    case .ready: "ready"
    case .failed: "failed"
    }
  }
}

/// The appearance a host passes to its surfaces.
extension UITraitCollection {
  var isDark: Bool { userInterfaceStyle == .dark }
}
