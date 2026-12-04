import ShowcaseInstruments
import XCTest

final class ShowTimeTests: XCTestCase {
  private struct Timing: Decodable {
    let stage: ShowTime.Stage
    let outcome: String
    let ms: Double?
    let into: ShowTime.Stage?

    var model: ShowTime.StageTiming {
      let value: ShowTime.Outcome =
        switch outcome {
        case "ran": .ran(durationMs: ms!)
        case "alreadyDone": .alreadyDone
        case "mergedInto": .mergedInto(into!)
        case "failed": .failed(durationMs: ms!)
        default: .notReached
        }
      return ShowTime.StageTiming(stage: stage, outcome: value)
    }
  }
  private struct File: Decodable {
    struct Expected: Decodable {
      let kind: ShowTime.Kind
      let total, waitForFrame, unattributed: String
      let stages: [ShowTime.Stage]
    }
    struct SampleCase: Decodable {
      let name: String
      let t0Ns, t1Ns, t2Ns: UInt64
      let boot: [Timing]
      let mount: Timing
      let expected: Expected?
    }
    struct Median: Decodable { let values: [Double]; let text: String? }
    struct Log: Decodable { let buildKey: String; let totals: [Double] }
    struct Append: Decodable {
      let key: String
      let total: Double
      init(from decoder: Decoder) throws {
        var container = try decoder.unkeyedContainer()
        key = try container.decode(String.self)
        total = try container.decode(Double.self)
      }
    }
    struct ColdLogCase: Decodable {
      let capacity: Int
      let appends: [Append]
      let afterAppends: Log
      let thenAppend: Append
      let afterNewBuild: Log
    }
    let samples: [SampleCase]
    let medians: [Median]
    let coldLog: ColdLogCase
  }

  func testSamples() throws {
    for item in try Fixtures.load("surface-clock", as: File.self).samples {
      let sample = ShowTime.sample(t0Ns: item.t0Ns, t1Ns: item.t1Ns, t2Ns: item.t2Ns,
                                   boot: item.boot.map(\.model), mount: item.mount.model)
      guard let expected = item.expected else {
        XCTAssertNil(sample, item.name)
        continue
      }
      guard let sample else { return XCTFail("no sample: \(item.name)") }
      XCTAssertEqual(sample.kind, expected.kind, item.name)
      XCTAssertEqual(Format.oneDecimal(sample.totalMs), expected.total, item.name)
      XCTAssertEqual(Format.oneDecimal(sample.waitForFrameMs), expected.waitForFrame, item.name)
      XCTAssertEqual(Format.oneDecimal(sample.unattributedMs), expected.unattributed, item.name)
      XCTAssertEqual(sample.stages.map(\.stage), expected.stages, item.name)
    }
  }

  func testMedians() throws {
    for item in try Fixtures.load("surface-clock", as: File.self).medians {
      XCTAssertEqual(ShowTime.median(item.values).map(Format.oneDecimal), item.text, "\(item.values)")
    }
  }

  func testColdLog() throws {
    let file = try Fixtures.load("surface-clock", as: File.self).coldLog
    XCTAssertEqual(ShowTime.ColdLog.capacity, file.capacity)
    func cold(_ total: Double) -> ShowTime.ColdSample {
      ShowTime.ColdSample(
        sample: ShowTime.Sample(kind: .cold, totalMs: total, stages: [], waitForFrameMs: 0, unattributedMs: 0),
        conditions: RunConditions(deviceModel: "fixture", osVersion: "0", buildConfiguration: .release,
                                  bundleSource: .embedded, refreshRateHz: 60, lowPowerMode: false,
                                  thermalState: .nominal, isSimulator: false))
    }
    var log = ShowTime.ColdLog(buildKey: file.appends[0].key)
    for append in file.appends { log = log.appending(cold(append.total), buildKey: append.key) }
    XCTAssertEqual(log.buildKey, file.afterAppends.buildKey)
    XCTAssertEqual(log.samples.map(\.sample.totalMs), file.afterAppends.totals)

    let decoded = try JSONDecoder().decode(ShowTime.ColdLog.self, from: JSONEncoder().encode(log))
    XCTAssertEqual(decoded, log, "the log is stored as JSON")

    log = log.appending(cold(file.thenAppend.total), buildKey: file.thenAppend.key)
    XCTAssertEqual(log.buildKey, file.afterNewBuild.buildKey)
    XCTAssertEqual(log.samples.map(\.sample.totalMs), file.afterNewBuild.totals)
  }
}
