// THE iOS BINDING: the runtime's ports bound to the base's real signals (`NitroBrownfield`). Compiled into
// the facade target by the package's root `Package.swift` only; the pure package `ios/Package.swift` (the one
// `swift test` builds on macOS) does not see this directory, so the core never depends on the base.
//
// When it runs: on the first entry into the library (`ContractRuntime.require`, through `firstEntryBinder`), before
// that entry does anything else. That is the earliest point the library controls without an app call: SwiftPM links
// the library statically, and no initializer of a static Swift library runs before something references it.
// In the binary `nuib package` builds, this file is compiled into the one public module, which is the base's facade
// itself: there is nothing to import, and the import is left out.
#if canImport(NitroBrownfield)
import NitroBrownfield
#endif

extension ContractRuntime {
  /// Binds the runtime to `BrownfieldRuntime.shared`: surface activity with its activation order
  /// (`activity(ofSurface:)` and `runtime(_:surface:didChange:)`), and the lifecycle (`generation`,
  /// `runtimeWillDestroy`, `runtimeDidBecomeReady`). Safe before `configure`: it only reads and adds a listener.
  static func bindToBase() {
    let runtime = BrownfieldRuntime.shared
    let signals = BaseSignals(
      activity: { id in
        runtime.activity(ofSurface: id).map { SurfaceActivityState(isActive: $0.isActive, activatedAt: $0.activatedAt) }
      },
      generation: { runtime.generation }
    )
    let listener = BaseListener(signals: signals)
    // The base holds listeners weakly; this one lives as long as the process.
    BaseListener.current = listener
    runtime.addListener(listener)
    bind(activity: signals, lifecycle: signals)
  }
}

/// Forwards the base's listener callbacks to the runtime's ports.
@MainActor
final class BaseListener: BrownfieldRuntimeListener {
  static var current: BaseListener?
  private let signals: BaseSignals

  init(signals: BaseSignals) {
    self.signals = signals
  }

  func runtimeWillDestroy(_ runtime: BrownfieldRuntime, generation: UInt64) {
    signals.runtimeWillDestroy(generation)
  }

  func runtimeDidBecomeReady(_ runtime: BrownfieldRuntime, generation: UInt64) {
    signals.runtimeDidBecomeReady(generation)
  }

  func runtime(_ runtime: BrownfieldRuntime, surface id: String, didChange activity: SurfaceActivity?) {
    signals.surfaceChanged(id)
  }
}
