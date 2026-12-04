import ShowcaseInstruments
import XCTest

final class ScriptedScrollTests: XCTestCase {
  private func offset(_ ms: Double, velocity: Double = 1_000, range: Double = 500) -> Double {
    ScriptedScroll.offset(elapsedMs: ms, velocityPerS: velocity, range: range)
  }

  func testMovesDownAtConstantVelocity() {
    XCTAssertEqual(offset(0), 0)
    XCTAssertEqual(offset(100), 100, accuracy: 1e-9)
    XCTAssertEqual(offset(250), 250, accuracy: 1e-9)
  }

  func testReversesExactlyAtTheBottomAndComesBack() {
    XCTAssertEqual(offset(500), 500, accuracy: 1e-9, "the turnaround is the end of the range")
    XCTAssertEqual(offset(600), 400, accuracy: 1e-9)
    XCTAssertEqual(offset(1_000), 0, accuracy: 1e-9, "back at the top after one full cycle")
  }

  func testKeepsGoingPastOneFullCycle() {
    XCTAssertEqual(offset(1_200), 200, accuracy: 1e-9)
    XCTAssertEqual(offset(1_700), 300, accuracy: 1e-9)
  }

  func testStaysAtTheTopWithoutARange() {
    XCTAssertEqual(offset(1_234, range: 0), 0, "Items 0")
    XCTAssertEqual(offset(1_234, range: -20), 0, "content shorter than the viewport")
    XCTAssertEqual(offset(-5), 0)
  }

  func testSpeedsOfTheStressControls() {
    XCTAssertEqual(ScriptedScroll.slowPointsPerSecond, 800)
    XCTAssertEqual(ScriptedScroll.fastPointsPerSecond, 2_400)
    // Fast, 1,000 rows of 72 pt in a 600 pt viewport: 2,400 pt after one second.
    XCTAssertEqual(ScriptedScroll.offset(elapsedMs: 1_000, velocityPerS: 2_400, range: 72_000 - 600), 2_400, accuracy: 1e-9)
  }
}

final class PooledFrameStatsTests: XCTestCase {
  private func run(_ timestamps: [Double], period: Double = 10) -> RecordedFrames {
    RecordedFrames(timestampsMs: timestamps, periodsMs: Array(repeating: period, count: timestamps.count))
  }

  func testIntervalsStayInsideEachRun() {
    // Two runs a second apart: the gap between them must not become an interval or dropped frames.
    let stats = PooledFrameStats.pool([run([0, 10, 20]), run([1_000, 1_010, 1_030])])
    XCTAssertEqual(stats.runs, 2)
    XCTAssertEqual(stats.frames, 6)
    XCTAssertEqual(stats.intervals, 4)
    XCTAssertEqual(stats.droppedFrames, 1, "only the 20 ms interval of the second run")
    XCTAssertEqual(stats.maxMs, 20)
    XCTAssertEqual(stats.p50Ms, 10)
    XCTAssertEqual(stats.droppedShareOfFrames ?? -1, 1.0 / 6.0, accuracy: 1e-12, "a share of the frames recorded")
  }

  func testPercentilesOverThePooledIntervals() {
    // Intervals 10, 10, 10, 10 and 30, 10, 10, 10: sorted 10 x 7 and 30.
    let stats = PooledFrameStats.pool([run([0, 10, 20, 30, 40]), run([500, 530, 540, 550, 560])])
    XCTAssertEqual(stats.intervals, 8)
    XCTAssertEqual(stats.p50Ms, 10)
    XCTAssertEqual(stats.p90Ms, 30, "rank ceil(0.9 x 8) = 8")
    XCTAssertEqual(stats.p99Ms, 30)
    XCTAssertEqual(stats.maxMs, 30)
    XCTAssertEqual(stats.droppedFrames, 2, "30 ms at a 10 ms period is 2 frames")
  }

  func testEmpty() {
    let stats = PooledFrameStats.pool([])
    XCTAssertEqual(stats.frames, 0)
    XCTAssertNil(stats.p50Ms)
    XCTAssertNil(stats.droppedShareOfFrames)
    XCTAssertEqual(PooledFrameStats.pool([run([5])]).intervals, 0, "one frame has no interval")
  }
}
