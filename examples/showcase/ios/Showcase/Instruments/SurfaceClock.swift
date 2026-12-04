import QuartzCore
import ShowcaseInstruments
import ShowcaseUI

/// Time to show one surface.
///
/// The host calls `markRequested()` just before it creates the host view (t0), then forwards the host's delegate
/// calls. t1 is taken when the state becomes `live`; t2 inside the first `CADisplayLink` callback after t1. The
/// sample is made once both t2 and the host's `SurfaceTimings` are in, in whichever order they arrive.
@MainActor
final class SurfaceClock: NSObject {
  private var t0Ns: UInt64?
  private var t1Ns: UInt64?
  private var t2Ns: UInt64?
  private var timings: SurfaceTimings?
  private var link: CADisplayLink?
  private(set) var sample: ShowTime.Sample?
  /// Called once, with the sample.
  var onSample: ((ShowTime.Sample) -> Void)?

  func markRequested() {
    t0Ns = MonotonicClock.nowNs()
  }

  func host(didChange state: SurfaceState) {
    guard case .live = state, t0Ns != nil, t1Ns == nil else { return }
    t1Ns = MonotonicClock.nowNs()
    let link = CADisplayLink(target: self, selector: #selector(firstFrame(_:)))
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  func host(didReport timings: SurfaceTimings) {
    self.timings = timings
    finish()
  }

  @objc private func firstFrame(_ link: CADisplayLink) {
    t2Ns = MonotonicClock.nowNs()
    link.invalidate()
    self.link = nil
    finish()
  }

  private func finish() {
    guard sample == nil, let t0Ns, let t1Ns, let t2Ns, let timings else { return }
    guard
      let sample = ShowTime.sample(
        t0Ns: t0Ns, t1Ns: t1Ns, t2Ns: t2Ns, boot: timings.boot.map(Self.timing), mount: Self.timing(timings.mount))
    else { return }
    self.sample = sample
    onSample?(sample)
  }

  private static func timing(_ timing: StageTiming) -> ShowTime.StageTiming {
    ShowTime.StageTiming(stage: stage(timing.stage), outcome: outcome(timing.outcome))
  }

  private static func stage(_ stage: BootStage) -> ShowTime.Stage {
    switch stage {
    case .createHermes: .createHermes
    case .prepareBytecode: .prepareBytecode
    case .evaluate: .evaluate
    case .mount: .mount
    }
  }

  private static func outcome(_ outcome: StageOutcome) -> ShowTime.Outcome {
    switch outcome {
    case .ran(let ms): .ran(durationMs: ms)
    case .alreadyDone: .alreadyDone
    case .mergedInto(let stage): .mergedInto(Self.stage(stage))
    case .failed(let ms): .failed(durationMs: ms)
    case .notReached: .notReached
    }
  }
}
