import Foundation
import ShowcaseInstruments

/// Keeps the last 10 cold samples on disk, with their conditions. The log starts over when the
/// build changes: the key is made from the app's version and the modification dates of the app binary and of the
/// `ShowcaseUI` framework, which carries the embedded bundle.
enum ColdSampleStore {
  private static let key = "showcase.coldSamples"

  static func load() -> ShowTime.ColdLog {
    guard
      let data = UserDefaults.standard.data(forKey: key),
      let log = try? JSONDecoder().decode(ShowTime.ColdLog.self, from: data),
      log.buildKey == buildKey
    else { return ShowTime.ColdLog(buildKey: buildKey) }
    return log
  }

  @discardableResult
  static func append(_ sample: ShowTime.ColdSample) -> ShowTime.ColdLog {
    let log = load().appending(sample, buildKey: buildKey)
    if let data = try? JSONEncoder().encode(log) { UserDefaults.standard.set(data, forKey: key) }
    return log
  }

  static let buildKey: String = {
    let info = Bundle.main.infoDictionary ?? [:]
    let version = "\(info["CFBundleShortVersionString"] ?? "?")-\(info["CFBundleVersion"] ?? "?")"
    func modified(_ url: URL?) -> String {
      guard let path = url?.path,
        let date = try? FileManager.default.attributesOfItem(atPath: path)[.modificationDate] as? Date
      else { return "none" }
      return String(Int64(date.timeIntervalSince1970 * 1000))
    }
    let framework = Bundle.main.privateFrameworksURL?.appendingPathComponent("ShowcaseUI.framework/ShowcaseUI")
    return "\(version)-\(modified(Bundle.main.executableURL))-\(modified(framework))"
  }()
}
