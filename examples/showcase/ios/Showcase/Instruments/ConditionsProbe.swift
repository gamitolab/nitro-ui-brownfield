import Foundation
import ShowcaseInstruments
import UIKit

/// Reads the conditions a result is taken under.
@MainActor
enum ConditionsProbe {
  static func current(
    itemCount: Int? = nil, cellType: String? = nil, runLengthS: Double? = nil, sampleSize: Int? = nil
  ) -> RunConditions {
    RunConditions(
      deviceModel: deviceModel,
      osVersion: "iOS \(UIDevice.current.systemVersion)",
      buildConfiguration: buildConfiguration,
      bundleSource: bundleSource,
      refreshRateHz: Double(UIScreen.main.maximumFramesPerSecond),
      lowPowerMode: ProcessInfo.processInfo.isLowPowerModeEnabled,
      thermalState: thermalState(ProcessInfo.processInfo.thermalState),
      isSimulator: isSimulator,
      itemCount: itemCount, cellType: cellType, runLengthS: runLengthS, sampleSize: sampleSize)
  }

  static var buildConfiguration: RunConditions.BuildConfiguration {
    #if DEBUG
      .debug
    #else
      .release
    #endif
  }

  /// The app links the release variant of `ShowcaseUI`, which loads only its embedded content (docs: "Operate").
  /// The library gives the host no way to ask which variant is linked or where the content came from,
  /// so the app states it from how it is built: a dev session (`nuib dev`, `nuib link --dev`) is never measured.
  static let bundleSource: RunConditions.BundleSource = .embedded

  static var isSimulator: Bool {
    #if targetEnvironment(simulator)
      true
    #else
      false
    #endif
  }

  /// The model identifier, for example "iPhone17,1"; on a simulator, the model it simulates.
  static var deviceModel: String {
    if let simulated = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] { return simulated }
    var system = utsname()
    uname(&system)
    return withUnsafeBytes(of: &system.machine) { bytes in
      String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self)
    }
  }

  static func thermalState(_ state: ProcessInfo.ThermalState) -> RunConditions.ThermalState {
    switch state {
    case .nominal: .nominal
    case .fair: .fair
    case .serious: .serious
    case .critical: .critical
    @unknown default: .unknown
    }
  }
}
