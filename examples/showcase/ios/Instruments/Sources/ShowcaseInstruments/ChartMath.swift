import Foundation

/// The maths behind the charts. Drawing stays in the app; what the drawing is made of lives here,
/// pinned by fixtures both platforms read: `chart-axis.json`, `chart-series.json`, `stage-medians.json`,
/// `cycle-deltas.json` and `stamp-selection.json`.

/// One axis of a chart: rounded-out bounds and a "nice" step, so the tick labels are short numbers.
public struct ChartAxis: Equatable, Sendable {
  public let lower: Double
  public let upper: Double
  public let step: Double

  /// The tick values from `lower` to `upper`, both included.
  public var ticks: [Double] {
    let count = Int(((upper - lower) / step).rounded())
    return (0...count).map { lower + Double($0) * step }
  }

  /// Where `value` sits between the bounds, 0...1 inside them.
  public func fraction(_ value: Double) -> Double { (value - lower) / (upper - lower) }

  /// The step is 1, 2, 2.5 or 5 times a power of ten: the smallest one whose rounded-out bounds need at most
  /// `maxTicks - 1` steps. Equal bounds get an upper bound one unit higher, so a flat series still has an axis.
  public static func nice(lower: Double, upper: Double, maxTicks: Int = 5) -> ChartAxis {
    let low = lower
    let high = upper > lower ? upper : lower + 1
    let intervals = Double(max(maxTicks - 1, 1))
    let raw = (high - low) / intervals
    let magnitude = pow(10, (log10(raw)).rounded(.down))
    for multiple in [1, 2, 2.5, 5, 10, 20, 25, 50] {
      let step = multiple * magnitude
      let from = (low / step + 1e-9).rounded(.down) * step
      let to = (high / step - 1e-9).rounded(.up) * step
      if (to - from) / step <= intervals + 1e-9 {
        return ChartAxis(lower: clean(from, step), upper: clean(to, step), step: step)
      }
    }
    return ChartAxis(lower: low, upper: high, step: high - low)
  }

  /// Removes binary noise from a multiple of the step (0.30000000000000004 becomes 0.3).
  private static func clean(_ value: Double, _ step: Double) -> Double {
    let digits = max(0, -Int((log10(step)).rounded(.down)) + 2)
    let scale = pow(10, Double(digits))
    return (value * scale).rounded() / scale
  }
}

/// The frame interval line of one solo run.
public enum FrameSeries {
  public struct Point: Equatable, Sendable {
    /// Seconds from the run's first frame to the frame that ends the interval.
    public let timeS: Double
    public let intervalMs: Double
  }

  /// One point per interval, as recorded: no smoothing, no averaging.
  public static func points(_ run: RecordedFrames) -> [Point] {
    let times = run.timestampsMs
    guard let first = times.first else { return [] }
    return times.indices.dropFirst().map { index in
      Point(timeS: (times[index] - first) / 1_000, intervalMs: times[index] - times[index - 1])
    }
  }

  /// The run a chart draws of a side's runs: the middle one ("run 2 of 3"); nil without runs.
  public static func middleRunIndex(count: Int) -> Int? {
    count > 0 ? (count - 1) / 2 : nil
  }
}

extension ShowTime {
  /// The segments of a show-to-first-frame bar, in boot order. `other` is the time to `live` that no stage covers
  /// (host creation, scheduling between stages).
  public enum Segment: String, Codable, Sendable, CaseIterable {
    case createHermes, prepareBytecode, evaluate, mount, other, waitForFrame
  }

  /// One bar of the show-to-first-frame chart: the median of each segment over the samples in which it ran, and the totals.
  public struct Breakdown: Equatable, Sendable {
    public struct Part: Equatable, Sendable {
      public let segment: Segment
      public let medianMs: Double
      /// Samples in which the segment ran.
      public let count: Int
    }

    public let segments: [Part]
    public let totalMedianMs: Double?
    public let fastestMs: Double?
    public let slowestMs: Double?
    public let count: Int

    /// The length of the stacked bar: the sum of the segment medians. It can differ from the median total.
    public var stackedMs: Double { segments.reduce(0) { $0 + $1.medianMs } }

    public func medianMs(_ segment: Segment) -> Double? { segments.first { $0.segment == segment }?.medianMs }

    public static func of(_ samples: [Sample]) -> Breakdown {
      var values: [Segment: [Double]] = [:]
      for sample in samples {
        for stage in sample.stages {
          values[segment(stage.stage), default: []].append(stage.ms)
        }
        values[.other, default: []].append(max(0, sample.unattributedMs))
        values[.waitForFrame, default: []].append(sample.waitForFrameMs)
      }
      let parts = Segment.allCases.compactMap { segment -> Part? in
        guard let list = values[segment], let median = ShowTime.median(list) else { return nil }
        return Part(segment: segment, medianMs: median, count: list.count)
      }
      let totals = samples.map(\.totalMs)
      return Breakdown(segments: parts, totalMedianMs: ShowTime.median(totals), fastestMs: totals.min(),
                       slowestMs: totals.max(), count: samples.count)
    }

    private static func segment(_ stage: Stage) -> Segment {
      switch stage {
      case .createHermes: .createHermes
      case .prepareBytecode: .prepareBytecode
      case .evaluate: .evaluate
      case .mount: .mount
      }
    }
  }
}

extension MemoryMath {
  /// The change of each cycle: the footprint after a cycle minus the one after the previous cycle, the
  /// first minus the baseline sampled before cycle 1, in MB.
  public static func cycleDeltasMB(baselineBytes: Double, footprintsBytes: [Double]) -> [Double] {
    zip([baselineBytes] + footprintsBytes, footprintsBytes).map { deltaMB(beforeBytes: $0, afterBytes: $1) }
  }
}

extension RunConditions {
  /// The items a chart draws as one set (spec 1, rule 4: stamped results are never mixed with others): those whose
  /// "Not representative" stamp equals the stamp of the last, most recent item. Order is kept.
  public static func sameStampAsLast<T>(_ items: [T], conditions: (T) -> RunConditions) -> [T] {
    guard let last = items.last else { return [] }
    let representative = conditions(last).isRepresentative
    return items.filter { conditions($0).isRepresentative == representative }
  }
}
