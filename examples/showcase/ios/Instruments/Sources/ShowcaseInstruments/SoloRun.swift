/// The scripted scroll of a solo run: constant velocity from the top to the bottom and back,
/// reversing at each end, as a function of the time since the scroll started. The app sets the list's content offset
/// to this value once per display-link tick, from one clock. The same rule is implemented on Android.
public enum ScriptedScroll {
  /// Slow and Fast of the stress controls, in points per second (dp per second on Android).
  public static let slowPointsPerSecond = 800.0
  public static let fastPointsPerSecond = 2_400.0

  /// The offset at `elapsedMs` for a list whose offset runs from 0 to `range` (content height minus viewport height),
  /// moving at `velocityPerS` in the same unit as `range`. A range of 0 or less (Items 0, content that fits) stays
  /// at 0.
  public static func offset(elapsedMs: Double, velocityPerS: Double, range: Double) -> Double {
    guard range > 0, velocityPerS > 0, elapsedMs > 0 else { return 0 }
    let travelled = velocityPerS * elapsedMs / 1_000
    let leg = travelled.truncatingRemainder(dividingBy: 2 * range)
    return leg <= range ? leg : 2 * range - leg
  }
}

/// One recording of a solo run: a timestamp and a refresh period per frame callback, in milliseconds, as
/// `FrameRecorder` keeps them.
public struct RecordedFrames: Equatable, Sendable {
  public let timestampsMs: [Double]
  public let periodsMs: [Double]

  public init(timestampsMs: [Double], periodsMs: [Double]) {
    precondition(timestampsMs.count == periodsMs.count, "one period per timestamp")
    self.timestampsMs = timestampsMs
    self.periodsMs = periodsMs
  }

  public var frames: Int { timestampsMs.count }
}

/// Frame interval statistics of one side, pooled over its solo runs.
///
/// Intervals are taken inside each run and then pooled: the gap between two runs is never an interval. Dropped frames
/// use the rule of `FrameStats` per interval; the result shows them as "N of M" with M the frames recorded on the
/// side.
public struct PooledFrameStats: Equatable, Sendable {
  public let runs: Int
  /// Frame callbacks recorded over all runs: the M of "dropped N of M".
  public let frames: Int
  public let intervals: Int
  public let droppedFrames: Int
  public let p50Ms: Double?
  public let p90Ms: Double?
  public let p99Ms: Double?
  public let maxMs: Double?

  /// Dropped frames as a share of the frames recorded, 0...1; nil without frames.
  public var droppedShareOfFrames: Double? { frames == 0 ? nil : Double(droppedFrames) / Double(frames) }

  public static func pool(_ runs: [RecordedFrames]) -> PooledFrameStats {
    var intervals: [Double] = []
    var dropped = 0
    for run in runs {
      for index in run.timestampsMs.indices.dropFirst() {
        let interval = run.timestampsMs[index] - run.timestampsMs[index - 1]
        intervals.append(interval)
        dropped += FrameStats.droppedFrames(intervalMs: interval, periodMs: run.periodsMs[index])
      }
    }
    let sorted = intervals.sorted()
    return PooledFrameStats(
      runs: runs.count,
      frames: runs.reduce(0) { $0 + $1.frames },
      intervals: intervals.count,
      droppedFrames: dropped,
      p50Ms: FrameStats.percentile(sorted: sorted, 50),
      p90Ms: FrameStats.percentile(sorted: sorted, 90),
      p99Ms: FrameStats.percentile(sorted: sorted, 99),
      maxMs: sorted.last)
  }
}
