// The two ports as one object fed by the base. The base-linked part (`ios/Base/BaseBinding.swift`) forwards the
// base's `BrownfieldRuntimeListener` callbacks to `surfaceChanged`, `runtimeWillDestroy` and `runtimeDidBecomeReady`,
// and reads activity and generation through the two closures. Everything else is here, pure Swift, so it is
// unit-tested with fakes of the base (the base's own types need UIKit and cannot load in `swift test` on macOS).

/// Surface activity and runtime lifecycle from the base, fanned out to the runtime's observers in subscription order.
@MainActor
package final class BaseSignals: SurfaceActivitySource, RuntimeLifecycleSource {
  private let readActivity: @MainActor (String) -> SurfaceActivityState?
  private let readGeneration: @MainActor () -> UInt64
  private var nextToken: UInt64 = 0
  private var activityObservers: [(token: UInt64, onChange: @MainActor (String) -> Void)] = []
  private var lifecycleObservers: [(
    token: UInt64, willDestroy: @MainActor (UInt64) -> Void, didBecomeReady: @MainActor (UInt64) -> Void
  )] = []

  /// `activity`: the base's `activity(ofSurface:)` as the port's state; `generation`: the base's `generation`.
  package init(
    activity: @escaping @MainActor (String) -> SurfaceActivityState?,
    generation: @escaping @MainActor () -> UInt64
  ) {
    readActivity = activity
    readGeneration = generation
  }

  package func activity(ofSurface id: String) -> SurfaceActivityState? { readActivity(id) }

  package var generation: UInt64 { readGeneration() }

  package func observeActivityChanges(_ onChange: @escaping @MainActor (String) -> Void) -> PortCancel {
    let token = take()
    activityObservers.append((token, onChange))
    return { [weak self] in self?.activityObservers.removeAll { $0.token == token } }
  }

  package func observeLifecycle(
    willDestroy: @escaping @MainActor (UInt64) -> Void,
    didBecomeReady: @escaping @MainActor (UInt64) -> Void
  ) -> PortCancel {
    let token = take()
    lifecycleObservers.append((token, willDestroy, didBecomeReady))
    return { [weak self] in self?.lifecycleObservers.removeAll { $0.token == token } }
  }

  /// The base: what `activity(ofSurface: id)` returns changed (nil once no host holds the id).
  package func surfaceChanged(_ id: String) {
    for observer in activityObservers { observer.onChange(id) }
  }

  /// The base: the runtime of `generation` is about to be destroyed; JavaScript is still alive.
  package func runtimeWillDestroy(_ generation: UInt64) {
    for observer in lifecycleObservers { observer.willDestroy(generation) }
  }

  /// The base: a runtime of `generation` evaluated the app bundle.
  package func runtimeDidBecomeReady(_ generation: UInt64) {
    for observer in lifecycleObservers { observer.didBecomeReady(generation) }
  }

  private func take() -> UInt64 {
    nextToken += 1
    return nextToken
  }
}

extension ContractRuntime {
  /// The binder of this build (see `firstEntryBinder`): the base's when the base is linked, none otherwise. In the
  /// binary `nuib package` builds, the runtime is compiled into the base's own module (the facade), which defines
  /// `NITRO_BROWNFIELD_BINARY_FACADE` because it cannot import itself.
  static var platformBinder: (@MainActor () -> Void)? {
    #if canImport(NitroBrownfield) || NITRO_BROWNFIELD_BINARY_FACADE
      return { bindToBase() }
    #else
      return nil
    #endif
  }
}
