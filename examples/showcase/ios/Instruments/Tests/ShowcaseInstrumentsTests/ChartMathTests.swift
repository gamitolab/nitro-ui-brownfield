import ShowcaseInstruments
import XCTest

final class ChartAxisTests: XCTestCase {
  private struct File: Decodable {
    struct Expected: Decodable { let lower, upper, step: Double; let ticks: [Double] }
    struct Case: Decodable {
      let name: String
      let lower, upper: Double
      let maxTicks: Int
      let expected: Expected
    }
    let axes: [Case]
  }

  func testNiceAxes() throws {
    for item in try Fixtures.load("chart-axis", as: File.self).axes {
      let axis = ChartAxis.nice(lower: item.lower, upper: item.upper, maxTicks: item.maxTicks)
      XCTAssertEqual(axis.lower, item.expected.lower, accuracy: 1e-9, item.name)
      XCTAssertEqual(axis.upper, item.expected.upper, accuracy: 1e-9, item.name)
      XCTAssertEqual(axis.step, item.expected.step, accuracy: 1e-9, item.name)
      XCTAssertEqual(axis.ticks.count, item.expected.ticks.count, item.name)
      for (tick, expected) in zip(axis.ticks, item.expected.ticks) {
        XCTAssertEqual(tick, expected, accuracy: 1e-9, item.name)
      }
    }
  }

  func testFractionPlacesAValueOnTheAxis() {
    let axis = ChartAxis.nice(lower: 96.4, upper: 97.4, maxTicks: 5)
    XCTAssertEqual(axis.fraction(96.0), 0, accuracy: 1e-9)
    XCTAssertEqual(axis.fraction(97.5), 1, accuracy: 1e-9)
    XCTAssertEqual(axis.fraction(96.75), 0.5, accuracy: 1e-9)
  }
}

final class FrameSeriesTests: XCTestCase {
  private struct File: Decodable {
    struct Series: Decodable { let name: String; let timestampsMs: [Double]; let expected: [[Double]] }
    struct Middle: Decodable { let count: Int; let index: Int? }
    let series: [Series]
    let middleRun: [Middle]
  }

  func testPoints() throws {
    for item in try Fixtures.load("chart-series", as: File.self).series {
      let frames = RecordedFrames(timestampsMs: item.timestampsMs, periodsMs: item.timestampsMs.map { _ in 16.7 })
      let points = FrameSeries.points(frames)
      XCTAssertEqual(points.count, item.expected.count, item.name)
      for (point, expected) in zip(points, item.expected) {
        XCTAssertEqual(point.timeS, expected[0], accuracy: 1e-9, item.name)
        XCTAssertEqual(point.intervalMs, expected[1], accuracy: 1e-9, item.name)
      }
    }
  }

  func testMiddleRun() throws {
    for item in try Fixtures.load("chart-series", as: File.self).middleRun {
      XCTAssertEqual(FrameSeries.middleRunIndex(count: item.count), item.index, "count \(item.count)")
    }
  }
}

final class StageBreakdownTests: XCTestCase {
  private struct File: Decodable {
    struct SampleCase: Decodable {
      let stages: [String: Double]
      let waitForFrame, unattributed, total: Double
    }
    struct Segment: Decodable {
      let name: String
      let ms: Double
      init(from decoder: Decoder) throws {
        var container = try decoder.unkeyedContainer()
        name = try container.decode(String.self)
        ms = try container.decode(Double.self)
      }
    }
    struct Expected: Decodable {
      let segments: [Segment]
      let totalMedian, fastest, slowest: Double?
      let count: Int
    }
    struct Case: Decodable { let name: String; let samples: [SampleCase]; let expected: Expected }
    let cases: [Case]
  }

  func testBreakdowns() throws {
    for item in try Fixtures.load("stage-medians", as: File.self).cases {
      let samples = item.samples.map { sample in
        ShowTime.Sample(
          kind: .cold, totalMs: sample.total,
          stages: ShowTime.Stage.allCases.compactMap { stage in
            sample.stages[stage.rawValue].map { ShowTime.StageDuration(stage: stage, ms: $0) }
          },
          waitForFrameMs: sample.waitForFrame, unattributedMs: sample.unattributed)
      }
      let breakdown = ShowTime.Breakdown.of(samples)
      XCTAssertEqual(breakdown.segments.map(\.segment.rawValue), item.expected.segments.map(\.name), item.name)
      for (segment, expected) in zip(breakdown.segments, item.expected.segments) {
        XCTAssertEqual(segment.medianMs, expected.ms, accuracy: 1e-9, "\(item.name): \(expected.name)")
      }
      XCTAssertEqual(breakdown.totalMedianMs, item.expected.totalMedian, item.name)
      XCTAssertEqual(breakdown.fastestMs, item.expected.fastest, item.name)
      XCTAssertEqual(breakdown.slowestMs, item.expected.slowest, item.name)
      XCTAssertEqual(breakdown.count, item.expected.count, item.name)
    }
  }

  func testStackedLengthIsTheSumOfTheSegments() {
    let sample = ShowTime.Sample(kind: .warm, totalMs: 25, stages: [.init(stage: .mount, ms: 16)], waitForFrameMs: 8, unattributedMs: 1)
    XCTAssertEqual(ShowTime.Breakdown.of([sample]).stackedMs, 25, accuracy: 1e-9)
  }
}

final class CycleDeltaTests: XCTestCase {
  private struct File: Decodable {
    struct Case: Decodable { let name: String; let baselineBytes: Double; let footprintsBytes: [Double]; let deltas: [String] }
    let cases: [Case]
  }

  func testDeltas() throws {
    for item in try Fixtures.load("cycle-deltas", as: File.self).cases {
      let deltas = MemoryMath.cycleDeltasMB(baselineBytes: item.baselineBytes, footprintsBytes: item.footprintsBytes)
      XCTAssertEqual(deltas.map(Format.oneDecimal), item.deltas, item.name)
    }
  }
}

final class StampSelectionTests: XCTestCase {
  private struct File: Decodable {
    struct Case: Decodable { let name: String; let representative: [Bool]; let kept: [Int] }
    let cases: [Case]
  }

  func testSameStampAsLast() throws {
    for item in try Fixtures.load("stamp-selection", as: File.self).cases {
      let items = item.representative.enumerated().map { index, representative in
        (index: index, conditions: RunConditions(
          deviceModel: "fixture", osVersion: "0", buildConfiguration: representative ? .release : .debug,
          bundleSource: .embedded, refreshRateHz: 60, lowPowerMode: false, thermalState: .nominal, isSimulator: false))
      }
      let kept = RunConditions.sameStampAsLast(items, conditions: \.conditions)
      XCTAssertEqual(kept.map(\.index), item.kept, item.name)
    }
  }
}
