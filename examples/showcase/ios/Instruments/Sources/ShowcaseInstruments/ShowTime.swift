/// Time to show a surface.
///
/// t0: the host asks for the surface (taken just before it creates the host view). t1: the surface's state becomes
/// `live`. t2: the first frame callback after t1. All three on one monotonic clock in nanoseconds
/// (`mach_continuous_time` on iOS, `SystemClock.elapsedRealtimeNanos` on Android). The stages come from the
/// library's `SurfaceTimings`, mirrored here so this package does not import the library.
public enum ShowTime {
  public enum Stage: String, Codable, Sendable, CaseIterable { case createHermes, prepareBytecode, evaluate, mount }

  /// The library's `StageOutcome`.
  public enum Outcome: Equatable, Sendable {
    case ran(durationMs: Double)
    case alreadyDone
    case mergedInto(Stage)
    case failed(durationMs: Double)
    case notReached
  }

  public struct StageTiming: Equatable, Sendable {
    public let stage: Stage
    public let outcome: Outcome
    public init(stage: Stage, outcome: Outcome) {
      self.stage = stage
      self.outcome = outcome
    }
  }

  /// Cold: this surface booted the runtime (a boot stage ran inside the measurement). Warm: the runtime was ready.
  public enum Kind: String, Codable, Sendable { case cold, warm }

  public struct StageDuration: Codable, Equatable, Sendable {
    public let stage: Stage
    public let ms: Double
    public init(stage: Stage, ms: Double) {
      self.stage = stage
      self.ms = ms
    }
  }

  public struct Sample: Codable, Equatable, Sendable {
    public let kind: Kind
    /// t0 to t2: "show to first frame after live".
    public let totalMs: Double
    /// The stages that ran, in boot order, mount last.
    public let stages: [StageDuration]
    /// t1 to t2.
    public let waitForFrameMs: Double
    /// t0 to t1 not covered by a stage: host creation, scheduling between stages.
    public let unattributedMs: Double

    public init(kind: Kind, totalMs: Double, stages: [StageDuration], waitForFrameMs: Double, unattributedMs: Double) {
      self.kind = kind
      self.totalMs = totalMs
      self.stages = stages
      self.waitForFrameMs = waitForFrameMs
      self.unattributedMs = unattributedMs
    }
  }

  /// One sample from the three marks and the surface's timings; nil when the mount did not run or the marks are out
  /// of order. A stage merged into another (Android's prepareBytecode) has no duration of its own.
  public static func sample(t0Ns: UInt64, t1Ns: UInt64, t2Ns: UInt64, boot: [StageTiming], mount: StageTiming) -> Sample? {
    guard t0Ns <= t1Ns, t1Ns <= t2Ns, case .ran = mount.outcome else { return nil }
    var stages: [StageDuration] = []
    var booted = false
    for timing in boot + [mount] {
      if case .ran(let ms) = timing.outcome {
        stages.append(StageDuration(stage: timing.stage, ms: ms))
        if timing.stage != .mount { booted = true }
      }
    }
    let toLiveMs = Double(t1Ns - t0Ns) / 1_000_000
    return Sample(
      kind: booted ? .cold : .warm,
      totalMs: Double(t2Ns - t0Ns) / 1_000_000,
      stages: stages,
      waitForFrameMs: Double(t2Ns - t1Ns) / 1_000_000,
      unattributedMs: toLiveMs - stages.reduce(0) { $0 + $1.ms }
    )
  }

  /// Median; the mean of the two middle values for an even count; nil when empty.
  public static func median(_ values: [Double]) -> Double? {
    guard !values.isEmpty else { return nil }
    let sorted = values.sorted()
    let middle = sorted.count / 2
    return sorted.count.isMultiple(of: 2) ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
  }

  /// One cold sample with the conditions it was taken under.
  public struct ColdSample: Codable, Equatable, Sendable {
    public let sample: Sample
    public let conditions: RunConditions
    public init(sample: Sample, conditions: RunConditions) {
      self.sample = sample
      self.conditions = conditions
    }
  }

  /// The cold samples kept on disk: one per launch, the last `capacity`, all from one build. A sample from another
  /// build (the app or the bundle changed) starts the log over.
  public struct ColdLog: Codable, Equatable, Sendable {
    public static let capacity = 10
    public private(set) var buildKey: String
    public private(set) var samples: [ColdSample]

    public init(buildKey: String, samples: [ColdSample] = []) {
      self.buildKey = buildKey
      self.samples = samples
    }

    public func appending(_ sample: ColdSample, buildKey: String) -> ColdLog {
      let kept = buildKey == self.buildKey ? samples : []
      return ColdLog(buildKey: buildKey, samples: Array((kept + [sample]).suffix(Self.capacity)))
    }
  }
}
