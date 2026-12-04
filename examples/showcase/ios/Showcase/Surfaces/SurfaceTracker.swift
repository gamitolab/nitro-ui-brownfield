import ShowcaseInstruments
import ShowcaseUI
import UIKit

/// Every surface host the app opened, by weak reference, with its last reported state. It feeds the live count of
/// the Surfaces screen and the lifecycle inspector. A host the app released is gone from `reachable` as soon as its
/// object is freed; a closed host the app still holds stays reachable until it lets go. The last `historyLimit`
/// records are kept after their host is freed, so the inspector can show them as released.
@MainActor
final class SurfaceRegistry {
  static let shared = SurfaceRegistry()

  final class Record {
    let name: String
    let id = UUID()
    weak var host: (any SurfaceHost)?
    fileprivate(set) var state: SurfaceState = .described
    fileprivate(set) var showMs: Double?

    init(name: String, host: any SurfaceHost) {
      self.name = name
      self.host = host
    }
  }

  static let historyLimit = 12
  private(set) var records: [Record] = []
  private struct Observer {
    weak var owner: AnyObject?
    let block: () -> Void
  }
  private var observers: [Observer] = []

  /// Hosts whose object still exists.
  var reachable: [Record] { records.filter { $0.host != nil } }
  /// Hosts in state `live` (a covered surface stays live).
  var live: [Record] { reachable.filter { if case .live = $0.state { true } else { false } } }

  fileprivate func add(_ record: Record) {
    records.append(record)
    changed()
  }

  fileprivate func changed() {
    while records.count > Self.historyLimit, let index = records.firstIndex(where: { $0.host == nil }) {
      records.remove(at: index)
    }
    observers.removeAll { $0.owner == nil }
    for observer in observers { observer.block() }
  }

  /// Calls `block` after every change while `owner` exists.
  func observe(owner: AnyObject, _ block: @escaping () -> Void) {
    observers.append(Observer(owner: owner, block: block))
  }

  /// Tells observers that something changed; called after a host is released.
  func sweep() { changed() }
}

/// The delegate of one host: keeps its state, forwards it to the registry, and times how long it took to show
///. The screen that owns the host keeps the tracker (hosts hold their delegate weakly).
///
/// Call `willCreateHost()` just before creating the host (t0), then `attach(_:)`.
@MainActor
final class SurfaceTracker: NSObject, SurfaceHostDelegate {
  let name: String
  let clock = SurfaceClock()
  private(set) var state: SurfaceState = .described
  private var record: SurfaceRegistry.Record?
  /// Called on every state change, after the registry.
  var onState: ((SurfaceState) -> Void)?
  /// Called once, when the time-to-show sample is ready.
  var onSample: ((ShowTime.Sample) -> Void)?

  init(name: String) {
    self.name = name
    super.init()
    clock.onSample = { [weak self] sample in
      self?.record?.showMs = sample.totalMs
      SurfaceRegistry.shared.sweep()
      if sample.kind == .warm, name == WarmSampleStore.surfaceName {
        WarmSampleStore.shared.append(ShowTime.ColdSample(sample: sample, conditions: ConditionsProbe.current()))
      }
      self?.onSample?(sample)
    }
  }

  func willCreateHost() { clock.markRequested() }

  func attach(_ host: any SurfaceHost) {
    host.delegate = self
    state = host.state
    let record = SurfaceRegistry.Record(name: name, host: host)
    record.state = host.state
    self.record = record
    SurfaceRegistry.shared.add(record)
  }

  func surfaceHost(_ host: any SurfaceHost, didChange state: SurfaceState) {
    self.state = state
    record?.state = state
    clock.host(didChange: state)
    SurfaceRegistry.shared.changed()
    onState?(state)
  }

  func surfaceHost(_ host: any SurfaceHost, didReport timings: SurfaceTimings) {
    clock.host(didReport: timings)
  }

  /// The state as the app writes it: "live", "failed". The cause is shown beside it (`SurfaceSlotView.cause`).
  static func describe(_ state: SurfaceState) -> String {
    switch state {
    case .described: "described"
    case .mounting: "mounting"
    case .live: "live"
    case .failed: "failed"
    case .closed: "closed"
    case .suspended: "suspended"
    }
  }
}
