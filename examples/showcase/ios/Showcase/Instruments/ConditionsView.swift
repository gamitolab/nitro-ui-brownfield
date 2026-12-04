import ShowcaseInstruments
import UIKit

/// The conditions a result is taken under, drawn as one line (Compare) or as a grid
/// (About these numbers). When the "Not representative" rule applies (rule 4) the view is stamped: a risk edge, the
/// "Not representative" tag and the reasons the rule found.
@MainActor
final class ConditionsView: UIView {
  enum Style { case line, detail }

  private let style: Style
  private let edge = CAShapeLayer()
  private var stamped = false

  init(_ conditions: RunConditions, style: Style) {
    self.style = style
    super.init(frame: .zero)
    accessibilityIdentifier = style == .line ? "conditions.line" : "conditions.detail"
    layer.cornerRadius = Metrics.radiusControl
    let reasons = conditions.notRepresentativeReasons
    stamped = !reasons.isEmpty
    backgroundColor = stamped ? Palette.riskFill : Palette.paper
    layer.borderWidth = stamped ? Metrics.borderPlate : 1

    var rows: [UIView] = []
    if stamped {
      let tag = TagLabel("Not representative", tone: .risk)
      tag.accessibilityIdentifier = "conditions.stamp"
      let reason = makeLabel(Self.reasonLine(reasons, conditions), font: UIFont.systemFont(ofSize: 12, weight: .medium), lines: 1)
      reason.lineBreakMode = .byTruncatingTail
      reason.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
      reason.setContentHuggingPriority(.defaultLow, for: .horizontal)
      reason.accessibilityIdentifier = "conditions.reasons"
      rows.append(hstack([tag, reason]))
    }
    switch style {
    case .line:
      let line = makeLabel(Self.line(conditions), font: Typography.caption, lines: 1)
      line.lineBreakMode = .byTruncatingTail
      line.accessibilityIdentifier = "conditions.text"
      rows.append(line)
    case .detail:
      let cells = Self.cells(conditions).map { cell -> UIView in
        let value = makeLabel(cell.value, font: UIFont.monospacedSystemFont(ofSize: 12, weight: .medium), lines: 1)
        value.lineBreakMode = .byTruncatingTail
        value.accessibilityIdentifier = "conditions.\(cell.key)"
        return vstack([makeLabel(cell.label, font: UIFont.systemFont(ofSize: 11), color: Palette.muted, lines: 1), value], spacing: 2)
      }
      let pairs = stride(from: 0, to: cells.count, by: 2).map { index -> UIView in
        let row = hstack(Array(cells[index..<min(index + 2, cells.count)]), spacing: Metrics.space3, alignment: .top)
        row.distribution = .fillEqually
        return row
      }
      rows.append(vstack(pairs, spacing: 10))
    }
    let column = vstack(rows, spacing: style == .detail ? Metrics.space3 : 4)
    column.translatesAutoresizingMaskIntoConstraints = false
    addSubview(column)
    let padding = style == .detail ? 14 : (stamped ? Metrics.space2 : 9)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: topAnchor, constant: padding),
      column.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -padding),
      column.leadingAnchor.constraint(equalTo: leadingAnchor, constant: style == .detail ? 14 : Metrics.space3),
      column.trailingAnchor.constraint(equalTo: trailingAnchor, constant: style == .detail ? -14 : -Metrics.space3),
    ])
    accessibilityValue = stamped ? "not representative" : "representative"
    refreshEdge()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    refreshEdge()
  }

  private func refreshEdge() {
    layer.borderColor = (stamped ? Palette.risk : Palette.hairline).resolvedColor(with: traitCollection).cgColor
  }

  // MARK: - Text

  static func build(_ conditions: RunConditions) -> String {
    conditions.buildConfiguration == .debug ? "Debug" : "Release"
  }

  static func bundle(_ conditions: RunConditions) -> String {
    conditions.bundleSource == .embedded ? "embedded" : "dev server"
  }

  static func device(_ conditions: RunConditions) -> String {
    conditions.deviceModel + (conditions.isSimulator ? " (simulator)" : "")
  }

  static func refresh(_ conditions: RunConditions) -> String { "\(Int(conditions.refreshRateHz)) Hz" }

  static func power(_ conditions: RunConditions) -> String { conditions.lowPowerMode ? "Low Power Mode" : "Normal" }

  static func thermal(_ conditions: RunConditions) -> String { conditions.thermalState.rawValue.capitalized }

  /// "iPhone17,3 (simulator) · iOS 27.2 · Debug · embedded · 120 Hz", plus power and thermal when they matter.
  static func line(_ conditions: RunConditions) -> String {
    var parts = [device(conditions), conditions.osVersion, build(conditions), bundle(conditions), refresh(conditions)]
    if conditions.lowPowerMode { parts.append("Low Power Mode") }
    if conditions.thermalState != .nominal { parts.append("thermal \(conditions.thermalState.rawValue)") }
    return parts.joined(separator: " · ")
  }

  /// The reasons of the "Not representative" rule as the stamp writes them: "Debug build · simulator".
  static func reasonLine(_ reasons: [RunConditions.NotRepresentativeReason], _ conditions: RunConditions) -> String {
    reasons.map { reason in
      switch reason {
      case .debugBuild: "Debug build"
      case .simulator: "simulator"
      case .devServer: "dev server"
      case .lowPowerMode: "Low Power Mode"
      case .thermalState: "thermal state \(conditions.thermalState.rawValue)"
      }
    }.joined(separator: " · ")
  }

  /// The sentence of the "Why results are stamped" callout: "This session runs a Debug build on a simulator."
  static func reasonSentence(_ conditions: RunConditions) -> String {
    let reasons = conditions.notRepresentativeReasons
    let subject = reasons.contains(.debugBuild) ? "a Debug build" : "a Release build"
    var extras: [String] = []
    for reason in reasons {
      switch reason {
      case .debugBuild: break
      case .simulator: extras.append("on a simulator")
      case .devServer: extras.append("from the dev server")
      case .lowPowerMode: extras.append("in Low Power Mode")
      case .thermalState: extras.append("with thermal state \(conditions.thermalState.rawValue)")
      }
    }
    return "This session runs \(([subject] + extras).joined(separator: " "))."
  }

  private static func cells(_ conditions: RunConditions) -> [(key: String, label: String, value: String)] {
    [
      ("device", "Device", conditions.deviceModel),
      ("os", "OS", conditions.osVersion),
      ("build", "Build configuration", build(conditions)),
      ("bundle", "Bundle source", bundle(conditions)),
      ("refresh", "Refresh rate", refresh(conditions)),
      ("power", "Power mode", power(conditions)),
      ("thermal", "Thermal state", thermal(conditions)),
      ("runsOn", "Runs on", conditions.isSimulator ? "Simulator" : "Device"),
    ]
  }
}
