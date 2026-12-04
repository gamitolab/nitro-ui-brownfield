/// Frame interval statistics over one recording.
///
/// Input is one timestamp and one refresh period per frame callback, in milliseconds. The interval of a callback is
/// its timestamp minus the previous one; the first callback has no interval. Each interval is judged against the
/// period of its own callback, because the display can change rate during a run.
public struct FrameStats: Equatable, Sendable {
  /// Intervals in the recording (callbacks minus one).
  public let intervals: Int
  /// For each interval longer than 1.5 x its period, `round(interval / period) - 1`, summed.
  public let droppedFrames: Int
  /// Frames the display had time for: intervals plus dropped frames. The denominator of the dropped share.
  public let expectedFrames: Int
  /// Nearest-rank percentiles of the interval, in ms; nil without intervals.
  public let p50Ms: Double?
  public let p90Ms: Double?
  public let p99Ms: Double?
  public let maxMs: Double?

  /// Dropped frames as a share of expected frames, 0...1; nil without intervals.
  public var droppedShare: Double? {
    expectedFrames == 0 ? nil : Double(droppedFrames) / Double(expectedFrames)
  }

  public static func compute(timestampsMs: [Double], periodsMs: [Double]) -> FrameStats {
    precondition(timestampsMs.count == periodsMs.count, "one period per timestamp")
    var intervals: [Double] = []
    intervals.reserveCapacity(max(timestampsMs.count - 1, 0))
    var dropped = 0
    for index in timestampsMs.indices.dropFirst() {
      let interval = timestampsMs[index] - timestampsMs[index - 1]
      intervals.append(interval)
      dropped += droppedFrames(intervalMs: interval, periodMs: periodsMs[index])
    }
    let sorted = intervals.sorted()
    return FrameStats(
      intervals: intervals.count,
      droppedFrames: dropped,
      expectedFrames: intervals.count + dropped,
      p50Ms: percentile(sorted: sorted, 50),
      p90Ms: percentile(sorted: sorted, 90),
      p99Ms: percentile(sorted: sorted, 99),
      maxMs: sorted.last
    )
  }

  /// Frames missed by one interval: 0 up to 1.5 x the period, else `round(interval / period) - 1` (ties away from
  /// zero, as on Android).
  public static func droppedFrames(intervalMs: Double, periodMs: Double) -> Int {
    guard periodMs > 0, intervalMs > 1.5 * periodMs else { return 0 }
    return Int((intervalMs / periodMs).rounded(.toNearestOrAwayFromZero)) - 1
  }

  /// Nearest-rank percentile: the value at rank `ceil(p / 100 x n)` of the sorted values. It is always a measured
  /// interval, never an interpolated one.
  public static func percentile(sorted: [Double], _ percent: Double) -> Double? {
    guard !sorted.isEmpty else { return nil }
    let rank = Int((percent / 100 * Double(sorted.count)).rounded(.up))
    return sorted[min(max(rank, 1), sorted.count) - 1]
  }

  /// Callbacks in the last 1,000 ms before `nowMs`, that one included: the frame rate readout, in frames per second.
  public static func frameRate(timestampsMs: [Double], nowMs: Double) -> Int {
    timestampsMs.reduce(0) { count, time in (time > nowMs - 1000 && time <= nowMs) ? count + 1 : count }
  }
}
