import Foundation

/// Reads `shared/fixtures/<name>.json`, the files the Android tests read too.
enum Fixtures {
  static let directory = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent()  // ShowcaseInstrumentsTests
    .deletingLastPathComponent()  // Tests
    .deletingLastPathComponent()  // Instruments
    .deletingLastPathComponent()  // ios
    .deletingLastPathComponent()  // repository root
    .appendingPathComponent("shared/fixtures")

  static func load<T: Decodable>(_ name: String, as type: T.Type) throws -> T {
    let data = try Data(contentsOf: directory.appendingPathComponent("\(name).json"))
    return try JSONDecoder().decode(T.self, from: data)
  }
}
