import ShowcaseInstruments
import XCTest

final class FormatTests: XCTestCase {
  private struct File: Decodable {
    struct Case: Decodable { let value: Double; let text: String }
    struct Mount: Decodable { let ms: Double; let text: String }
    let oneDecimal: [Case]
    let mountTime: [Mount]
  }

  func testOneDecimal() throws {
    for item in try Fixtures.load("format", as: File.self).oneDecimal {
      XCTAssertEqual(Format.oneDecimal(item.value), item.text, "value \(item.value)")
    }
  }

  /// A mount time of a second or more is written in seconds, so the stamped note on the narrowest card never grows
  /// past "999.9 ms".
  func testMountTime() throws {
    for item in try Fixtures.load("format", as: File.self).mountTime {
      XCTAssertEqual(Format.mountTime(item.ms), item.text, "ms \(item.ms)")
    }
  }
}
