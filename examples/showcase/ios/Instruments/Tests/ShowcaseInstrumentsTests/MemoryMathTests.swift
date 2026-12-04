import ShowcaseInstruments
import XCTest

final class MemoryMathTests: XCTestCase {
  private struct File: Decodable {
    struct Megabytes: Decodable { let bytes: Double; let text: String }
    struct Delta: Decodable { let beforeBytes, afterBytes: Double; let text: String }
    struct Slope: Decodable { let name: String; let footprintKB: [Double]; let text: String? }
    let megabytes: [Megabytes]
    let deltas: [Delta]
    let slopes: [Slope]
  }

  func testRecordedCases() throws {
    let file = try Fixtures.load("memory", as: File.self)
    for item in file.megabytes {
      XCTAssertEqual(Format.oneDecimal(MemoryMath.megabytes(item.bytes)), item.text)
    }
    for item in file.deltas {
      XCTAssertEqual(Format.oneDecimal(MemoryMath.deltaMB(beforeBytes: item.beforeBytes, afterBytes: item.afterBytes)), item.text)
    }
    for item in file.slopes {
      let slope = MemoryMath.slopeKBPerCycle(footprintsBytes: item.footprintKB.map { $0 * 1024 })
      XCTAssertEqual(slope.map(Format.oneDecimal), item.text, item.name)
    }
  }
}
