import ShowcaseUI

/// The one observer of `BrownfieldRuntime` (Swift takes a single weak observer, so the app keeps this one strongly and
/// fans the changes out). Installed in `AppDelegate` before the first host opens, so it sees the first boot.
///
/// The runtime reports `booting(stage)` as each boot stage starts and `ready` once the three boot stages are done;
/// `didFinishBoot` delivers the `BootReport` at the end of a boot.
@MainActor
final class RuntimeWatcher: BrownfieldRuntimeObserver {
  static let shared = RuntimeWatcher()

  private struct Observer {
    weak var owner: AnyObject?
    let block: () -> Void
  }
  private var observers: [Observer] = []

  /// The boot report of the most recent boot, if one finished.
  private(set) var lastReport: BootReport?

  func install() {
    BrownfieldRuntime.shared.observer = self
  }

  var state: RuntimeState { BrownfieldRuntime.shared.state }

  /// Calls `block` after every change while `owner` exists.
  func observe(owner: AnyObject, _ block: @escaping () -> Void) {
    observers.append(Observer(owner: owner, block: block))
  }

  func runtime(_ runtime: BrownfieldRuntime, didChange state: RuntimeState) {
    notify()
  }

  func runtime(_ runtime: BrownfieldRuntime, didFinishBoot report: BootReport) {
    lastReport = report
    notify()
  }

  private func notify() {
    observers.removeAll { $0.owner == nil }
    for observer in observers { observer.block() }
  }

  /// The three boot stages in the documented order (`BootStage`); `mount` is the fourth, once per host.
  static let bootStages: [BootStage] = [.createHermes, .prepareBytecode, .evaluate]

  /// Boot stages the runtime is past: every stage before the one it is booting, all three once it is ready.
  static func bootStagesDone(_ state: RuntimeState) -> Int {
    switch state {
    case .notStarted, .failed: 0
    case .booting(let stage): bootStages.firstIndex(of: stage) ?? 0
    case .ready: bootStages.count
    }
  }

  /// "runtime ready", "runtime booting · evaluate", as the Home chip writes it.
  static func describe(_ state: RuntimeState) -> String {
    switch state {
    case .notStarted: "runtime not started"
    case .booting(let stage): "runtime booting · \(stage.rawValue)"
    case .ready: "runtime ready"
    case .failed(let failure): "runtime failed · \(failure.cause.stringValue)"
    }
  }
}
