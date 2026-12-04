import Foundation
import ShowcaseInstruments

/// Tells any number of owners that a store changed. An owner that is gone is dropped; nothing is retained.
@MainActor
final class ChangeSignal {
  private struct Observer {
    weak var owner: AnyObject?
    let block: () -> Void
  }
  private var observers: [Observer] = []

  /// Calls `block` after every change while `owner` exists.
  func observe(owner: AnyObject, _ block: @escaping () -> Void) {
    observers.append(Observer(owner: owner, block: block))
  }

  func fire() {
    observers.removeAll { $0.owner == nil }
    for observer in observers { observer.block() }
  }
}

/// The mount and close cycles of this process: one store for the Lifecycle inspector
/// and the memory chart. Nothing is persisted.
@MainActor
final class CycleStore {
  struct Result {
    /// The footprint sampled just before cycle 1.
    let baselineBytes: UInt64?
    let cycles: [CycleRunner.Cycle]
    let conditions: RunConditions
    let finishedAt: Date

    var footprints: [Double] { cycles.map { Double($0.footprintBytes) } }
    var slopeKBPerCycle: Double? { MemoryMath.slopeKBPerCycle(footprintsBytes: footprints) }
    /// Per cycle, MB: the footprint after it minus the one after the previous cycle (cycle 1: minus the baseline).
    var deltasMB: [Double]? {
      baselineBytes.map { MemoryMath.cycleDeltasMB(baselineBytes: Double($0), footprintsBytes: footprints) }
    }
  }

  struct Progress: Equatable {
    let cycle: Int
    let of: Int
    let step: CycleRunner.Step
  }

  static let shared = CycleStore()
  static let cycles = 20

  private(set) var latest: Result?
  private(set) var progress: Progress?
  private(set) var isRunning = false
  let changed = ChangeSignal()

  /// Runs `runner` for 20 cycles and keeps the result; nil when a host did not reach `live` (the run is discarded and
  /// the last kept result stays). `onCycle` gets the number of each finished cycle.
  func run(_ runner: CycleRunner, onCycle: @escaping (Int) -> Void = { _ in }) async -> Result? {
    guard !isRunning else { return nil }
    isRunning = true
    report(Progress(cycle: 1, of: Self.cycles, step: .mounting))
    runner.onStep = { [weak self] cycle, step in self?.report(Progress(cycle: cycle, of: Self.cycles, step: step)) }
    let conditions = ConditionsProbe.current(sampleSize: Self.cycles)
    let cycles = await runner.run(cycles: Self.cycles, progress: onCycle)
    runner.onStep = nil
    isRunning = false
    progress = nil
    if let cycles {
      latest = Result(baselineBytes: runner.baselineBytes, cycles: cycles, conditions: conditions, finishedAt: Date())
    }
    changed.fire()
    return cycles == nil ? nil : latest
  }

  private func report(_ progress: Progress) {
    guard progress != self.progress else { return }
    self.progress = progress
    changed.fire()
  }
}

/// The warm samples of show to first frame in this process: the last 10 warm samples of the
/// `TrailCard` surface, the surface whose first mount is the cold sample, from any host that opens it ("Record 10 warm
/// samples", the cycles, the Surfaces screens). In memory only. A warm sample has the shape of a cold one: the sample
/// and its conditions.
@MainActor
final class WarmSampleStore {
  static let shared = WarmSampleStore()
  static let surfaceName = "TrailCard"
  static let capacity = 10

  private(set) var samples: [ShowTime.ColdSample] = []
  /// "Record 10 warm samples" in progress: the samples recorded so far.
  private(set) var recording: Int?
  let changed = ChangeSignal()

  func append(_ sample: ShowTime.ColdSample) {
    samples = Array((samples + [sample]).suffix(Self.capacity))
    changed.fire()
  }

  /// Mounts and closes `TrailCard` 10 times in `tray`; false when a host did not reach `live`.
  func record(with runner: CycleRunner) async -> Bool {
    guard recording == nil else { return false }
    recording = 0
    changed.fire()
    let finished = await runner.warmMounts(count: Self.capacity) { [weak self] index in
      self?.recording = index
      self?.changed.fire()
    }
    recording = nil
    changed.fire()
    return finished
  }
}

/// The samples the show-to-first-frame chart draws: the cold log on disk and the warm samples of this
/// process, filtered to one stamp (spec 1, rule 4). Warm samples come after the cold sample of this launch, so they
/// are the most recent; the stamp of the last of them (or of the last cold sample) decides.
struct ShowSampleSet {
  let cold: [ShowTime.ColdSample]
  let warm: [ShowTime.ColdSample]

  @MainActor static func current() -> ShowSampleSet {
    let log = ColdSampleStore.load().samples
    let warm = WarmSampleStore.shared.samples
    let tagged = log.map { (cold: true, sample: $0) } + warm.map { (cold: false, sample: $0) }
    let kept = RunConditions.sameStampAsLast(tagged, conditions: \.sample.conditions)
    return ShowSampleSet(cold: kept.filter(\.cold).map(\.sample), warm: kept.filter { !$0.cold }.map(\.sample))
  }

  var coldBreakdown: ShowTime.Breakdown { ShowTime.Breakdown.of(cold.map(\.sample)) }
  var warmBreakdown: ShowTime.Breakdown { ShowTime.Breakdown.of(warm.map(\.sample)) }
  /// The conditions of the set: the most recent sample's.
  var conditions: RunConditions? { (warm.last ?? cold.last)?.conditions }
  var isEmpty: Bool { cold.isEmpty && warm.isEmpty }
}
