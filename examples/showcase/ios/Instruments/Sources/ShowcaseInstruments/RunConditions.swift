/// The conditions every result carries, and the "Not representative" rule (rule 4).
public struct RunConditions: Codable, Equatable, Sendable {
  public enum BuildConfiguration: String, Codable, Sendable { case debug, release }
  /// Where the surfaces' JavaScript comes from: the bundle embedded in the artifact, or a dev server.
  public enum BundleSource: String, Codable, Sendable { case embedded, devServer }
  /// iOS `ProcessInfo.ThermalState`; Android's thermal status mapped onto it. `unknown` where the platform cannot
  /// tell (Android below API 29).
  public enum ThermalState: String, Codable, Sendable { case nominal, fair, serious, critical, unknown }

  public enum NotRepresentativeReason: String, Codable, Sendable, CaseIterable {
    case debugBuild, simulator, devServer, lowPowerMode, thermalState
  }

  public var deviceModel: String
  public var osVersion: String
  public var buildConfiguration: BuildConfiguration
  public var bundleSource: BundleSource
  public var refreshRateHz: Double
  public var lowPowerMode: Bool
  public var thermalState: ThermalState
  /// A simulator (iOS) or an emulator (Android).
  public var isSimulator: Bool
  public var itemCount: Int?
  public var cellType: String?
  public var runLengthS: Double?
  public var sampleSize: Int?

  public init(
    deviceModel: String, osVersion: String, buildConfiguration: BuildConfiguration, bundleSource: BundleSource,
    refreshRateHz: Double, lowPowerMode: Bool, thermalState: ThermalState, isSimulator: Bool,
    itemCount: Int? = nil, cellType: String? = nil, runLengthS: Double? = nil, sampleSize: Int? = nil
  ) {
    self.deviceModel = deviceModel
    self.osVersion = osVersion
    self.buildConfiguration = buildConfiguration
    self.bundleSource = bundleSource
    self.refreshRateHz = refreshRateHz
    self.lowPowerMode = lowPowerMode
    self.thermalState = thermalState
    self.isSimulator = isSimulator
    self.itemCount = itemCount
    self.cellType = cellType
    self.runLengthS = runLengthS
    self.sampleSize = sampleSize
  }

  /// Why a result taken under these conditions is not representative, in a fixed order; empty when it is.
  /// A thermal state above "fair" counts, and so does an unknown one: the rule needs the state to be known to be
  /// at most "fair".
  public var notRepresentativeReasons: [NotRepresentativeReason] {
    var reasons: [NotRepresentativeReason] = []
    if buildConfiguration == .debug { reasons.append(.debugBuild) }
    if isSimulator { reasons.append(.simulator) }
    if bundleSource == .devServer { reasons.append(.devServer) }
    if lowPowerMode { reasons.append(.lowPowerMode) }
    switch thermalState {
    case .nominal, .fair: break
    case .serious, .critical, .unknown: reasons.append(.thermalState)
    }
    return reasons
  }

  public var isRepresentative: Bool { notRepresentativeReasons.isEmpty }
}
