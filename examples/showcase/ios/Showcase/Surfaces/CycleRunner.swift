import ShowcaseInstruments
import ShowcaseUI
import UIKit

/// Mount and unmount cycles. One cycle: create a `TrailCard` host in the tray, wait for `live`,
/// wait 500 ms, `close()` and remove it, ask the JavaScript engine to collect, wait 500 ms, sample the footprint.
/// After each cycle it also records the hosts still `live` (must be 0) and the host objects still reachable (weak
/// references that are not nil). The footprint is also sampled once before cycle 1: the baseline of the chart.
///
/// The collection is what makes the sample mean "memory the cycle left behind". A closed surface's React tree and
/// its native views are garbage, but they stay in memory until the JavaScript engine collects them, and the engine
/// collects by its own heap thresholds, not after each close. Without the request the chart draws that garbage
/// piling up (issue #18).
@MainActor
final class CycleRunner {
  struct Cycle {
    let footprintBytes: UInt64
    let liveHosts: Int
    let reachableHosts: Int
  }

  /// Where a cycle is, for the measuring state of the chart ("Cycle 7 of 20", mounting / live / closed).
  enum Step: String { case mounting, live, closed }

  private final class WeakHost {
    weak var host: SurfaceHostView?
    init(_ host: SurfaceHostView) { self.host = host }
  }

  private let tray: UIView
  private var hosts: [WeakHost] = []
  private(set) var isRunning = false
  /// The footprint sampled just before cycle 1 of the last run.
  private(set) var baselineBytes: UInt64?
  /// Called when a cycle starts mounting, reaches `live`, and is closed.
  var onStep: ((Int, Step) -> Void)?

  /// The tray must be in the window with a size: an embedded host mounts once it is in a window and has a size.
  init(tray: UIView) { self.tray = tray }

  /// Runs the cycles; nil when a host does not reach `live` within 10 s (the run is discarded).
  func run(cycles count: Int = 20, progress: @escaping (Int) -> Void) async -> [Cycle]? {
    guard !isRunning else { return nil }
    isRunning = true
    defer { isRunning = false }
    hosts = []
    baselineBytes = MemorySampler.footprintBytes()
    var cycles: [Cycle] = []
    for index in 1...count {
      // The host is created and closed in its own function, so no strong reference is left in this scope when the
      // cycle is sampled.
      guard await mountAndClose(cycle: index) else { return nil }
      // Only here, not in `mountAndClose`: the warm samples share it, and a collection queued there would run
      // inside the next sample's time to show. The collection runs on the JavaScript queue, after the unmount.
      BrownfieldRuntime.shared.handleMemoryPressure()
      await pause(milliseconds: 500)
      let live = hosts.compactMap(\.host).filter { if case .live = $0.state { true } else { false } }.count
      cycles.append(Cycle(
        footprintBytes: MemorySampler.footprintBytes() ?? 0,
        liveHosts: live,
        reachableHosts: hosts.filter { $0.host != nil }.count))
      progress(index)
    }
    return cycles
  }

  /// Warm samples on demand ("10 samples per run"): the same mount and close as a cycle, `count`
  /// times, with the runtime already ready. Each host's tracker reports its sample to `WarmSampleStore`. False when a
  /// host did not reach `live`.
  func warmMounts(count: Int = 10, progress: @escaping (Int) -> Void) async -> Bool {
    guard !isRunning else { return false }
    isRunning = true
    defer { isRunning = false }
    hosts = []
    for index in 1...count {
      guard await mountAndClose(cycle: index) else { return false }
      progress(index)
    }
    return true
  }

  /// One host: create it in the tray, wait for `live`, wait 500 ms, `close()` and remove it.
  private func mountAndClose(cycle: Int) async -> Bool {
    onStep?(cycle, .mounting)
    let tracker = SurfaceTracker(name: "TrailCard")
    tracker.willCreateHost()
    let host = TrailCard.view(trailId: 1, units: .km)
    tracker.attach(host)
    host.frame = tray.bounds
    host.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    tray.addSubview(host)
    hosts.append(WeakHost(host))
    guard await waitForLive(tracker) else {
      host.close()
      host.removeFromSuperview()
      return false
    }
    onStep?(cycle, .live)
    await pause(milliseconds: 500)
    host.close()
    host.removeFromSuperview()
    SurfaceRegistry.shared.sweep()
    onStep?(cycle, .closed)
    return true
  }

  private func waitForLive(_ tracker: SurfaceTracker) async -> Bool {
    for _ in 0..<500 {
      switch tracker.state {
      case .live: return true
      case .failed, .closed: return false
      default: await pause(milliseconds: 20)
      }
    }
    return false
  }

  private func pause(milliseconds: UInt64) async {
    try? await Task.sleep(nanoseconds: milliseconds * 1_000_000)
  }
}
