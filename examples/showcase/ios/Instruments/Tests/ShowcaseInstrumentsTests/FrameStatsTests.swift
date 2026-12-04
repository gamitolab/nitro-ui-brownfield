import ShowcaseInstruments
import XCTest

final class FrameStatsTests: XCTestCase {
  private struct File: Decodable {
    struct Expected: Decodable {
      let intervals, dropped, expectedFrames, frameRate: Int
      let droppedSharePercent, p50, p90, p99, max: String?
    }
    struct Case: Decodable {
      let name: String
      let timestampsMs, periodsMs: [Double]
      let nowMs: Double
      let expected: Expected
    }
    let cases: [Case]
  }

  private func text(_ value: Double?) -> String? { value.map(Format.oneDecimal) }

  func testRecordedCases() throws {
    let cases = try Fixtures.load("frames", as: File.self).cases
    XCTAssertFalse(cases.isEmpty)
    for item in cases {
      let stats = FrameStats.compute(timestampsMs: item.timestampsMs, periodsMs: item.periodsMs)
      let expected = item.expected
      XCTAssertEqual(stats.intervals, expected.intervals, item.name)
      XCTAssertEqual(stats.droppedFrames, expected.dropped, item.name)
      XCTAssertEqual(stats.expectedFrames, expected.expectedFrames, item.name)
      XCTAssertEqual(text(stats.droppedShare.map { $0 * 100 }), expected.droppedSharePercent, item.name)
      XCTAssertEqual(text(stats.p50Ms), expected.p50, item.name)
      XCTAssertEqual(text(stats.p90Ms), expected.p90, item.name)
      XCTAssertEqual(text(stats.p99Ms), expected.p99, item.name)
      XCTAssertEqual(text(stats.maxMs), expected.max, item.name)
      XCTAssertEqual(FrameStats.frameRate(timestampsMs: item.timestampsMs, nowMs: item.nowMs), expected.frameRate, item.name)
    }
  }

  func testDroppedFrameThreshold() {
    XCTAssertEqual(FrameStats.droppedFrames(intervalMs: 15, periodMs: 10), 0, "exactly 1.5x is not dropped")
    XCTAssertEqual(FrameStats.droppedFrames(intervalMs: 15.1, periodMs: 10), 1)
    XCTAssertEqual(FrameStats.droppedFrames(intervalMs: 25, periodMs: 10), 2, "2.5x rounds away from zero")
    XCTAssertEqual(FrameStats.droppedFrames(intervalMs: 10, periodMs: 0), 0, "no period, nothing judged")
  }
}
