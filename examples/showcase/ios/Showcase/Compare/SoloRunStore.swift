import Foundation
import ShowcaseInstruments

/// The finished solo runs, kept in the process for the charts. Nothing is persisted.
@MainActor
final class SoloRunStore {
  enum Side: String { case native, react }

  /// One run of the six: what it recorded and under which settings and conditions.
  struct Run {
    let index: Int
    let side: Side
    let frames: RecordedFrames
    let memoryStartBytes: UInt64?
    let memoryEndBytes: UInt64?
    let conditions: RunConditions
    let settings: CompareSettings
    /// The Nitro UI list was scrolled by hand: the lookup of its scroll view failed.
    let manual: Bool

    var memoryDeltaMB: Double? {
      guard let start = memoryStartBytes, let end = memoryEndBytes else { return nil }
      return MemoryMath.deltaMB(beforeBytes: Double(start), afterBytes: Double(end))
    }
  }

  /// A finished series of six runs, three per side, alternating.
  struct Series {
    let runs: [Run]
    let finishedAt: Date

    func runs(_ side: Side) -> [Run] { runs.filter { $0.side == side } }

    func stats(_ side: Side) -> PooledFrameStats { PooledFrameStats.pool(runs(side).map(\.frames)) }

    /// The mean of the per-run memory deltas (end minus start) of a side, in MB; nil when a sample is missing.
    func meanMemoryDeltaMB(_ side: Side) -> Double? {
      let deltas = runs(side).compactMap(\.memoryDeltaMB)
      guard !deltas.isEmpty, deltas.count == runs(side).count else { return nil }
      return deltas.reduce(0, +) / Double(deltas.count)
    }

    var hasManualRuns: Bool { runs.contains(where: \.manual) }

    /// The conditions of the series: the first run that was not representative, else the last run. A series with
    /// one stamped run is stamped as a whole.
    var conditions: RunConditions? {
      runs.first(where: { !$0.conditions.isRepresentative })?.conditions ?? runs.last?.conditions
    }
  }

  /// The run of a series in progress, for the charts' measuring state. Reported when a run starts, never during it
  /// (nothing is formatted while a run records).
  struct Progress: Equatable {
    let run: Int
    let of: Int
    let side: Side
  }

  static let shared = SoloRunStore()

  /// The last finished series; replaced by the next one.
  private(set) var latest: Series?
  /// The run in progress; nil when no series is running.
  private(set) var progress: Progress?
  /// Fires after `latest` or `progress` changes.
  let changed = ChangeSignal()

  func keep(_ runs: [Run]) {
    latest = Series(runs: runs, finishedAt: Date())
    progress = nil
    changed.fire()
  }

  func report(_ progress: Progress?) {
    guard progress != self.progress else { return }
    self.progress = progress
    changed.fire()
  }
}
