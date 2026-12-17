// PORTS: what the binding to the base (`ios/Base`) binds. The core is written and tested against these; nothing here
// imports Nitro or the base. `package` access keeps them out of the app-facing API while the core module of the same
// SwiftPM package can bind them.
//
// Inbound side (what the generated code calls, `FIXED_RUNTIME` in `src/generator/emit/names.ts`): `ContractCall`
// (generated consumers), `ContractCore` and `JSValueSource` (generated Nitro adapters). Outbound side (what the core reads):
// the two protocols below, installed through `ContractRuntime.bind(activity:lifecycle:)`, the single binding point.

/// Activity of one provider scope (a surface of the base), as the base reports it.
package struct SurfaceActivityState: Sendable, Equatable {
  /// Between `viewDidAppear` and `viewWillDisappear`.
  package var isActive: Bool
  /// Order in which scopes became active; higher is later. Frozen by the base across app-wide events.
  package var activatedAt: UInt64

  package init(isActive: Bool, activatedAt: UInt64) {
    self.isActive = isActive
    self.activatedAt = activatedAt
  }
}

/// Cancels a port subscription.
package typealias PortCancel = @MainActor () -> Void

/// Surface activity from the base (bound to `BrownfieldRuntime.activity(ofSurface:)` and
/// the `runtime(_:surface:didChange:)` notification).
@MainActor
package protocol SurfaceActivitySource: AnyObject {
  /// Activity of the scope with this id, or nil when no such scope is registered (treated as not active).
  func activity(ofSurface id: String) -> SurfaceActivityState?
  /// Calls `onChange` with the id whose activity changed, on the main thread, until the returned cancel runs.
  func observeActivityChanges(_ onChange: @escaping @MainActor (String) -> Void) -> PortCancel
}

/// Runtime lifecycle from the base (bound to `BrownfieldRuntimeListener` and
/// `BrownfieldRuntime.generation`).
@MainActor
package protocol RuntimeLifecycleSource: AnyObject {
  /// The current runtime generation; it changes each time a JavaScript runtime is created.
  var generation: UInt64 { get }
  /// `willDestroy(generation)` before a runtime is destroyed (JavaScript still alive);
  /// `didBecomeReady(generation)` after a new runtime evaluated the bundle. On the main thread, in order.
  func observeLifecycle(
    willDestroy: @escaping @MainActor (UInt64) -> Void,
    didBecomeReady: @escaping @MainActor (UInt64) -> Void
  ) -> PortCancel
}

/// No base bound: no scope is active, generation 0, no lifecycle events. Host-to-host contracts work.
@MainActor
package final class UnboundActivity: SurfaceActivitySource {
  /// Nonisolated: it is a default argument of the runtime's initializer, which a Swift 5 module (the binary's facade)
  /// evaluates outside the main actor.
  nonisolated package init() {}
  package func activity(ofSurface id: String) -> SurfaceActivityState? { nil }
  package func observeActivityChanges(_ onChange: @escaping @MainActor (String) -> Void) -> PortCancel { {} }
}

@MainActor
package final class UnboundLifecycle: RuntimeLifecycleSource {
  /// Nonisolated for the same reason as `UnboundActivity.init()`.
  nonisolated package init() {}
  package var generation: UInt64 { 0 }
  package func observeLifecycle(
    willDestroy: @escaping @MainActor (UInt64) -> Void,
    didBecomeReady: @escaping @MainActor (UInt64) -> Void
  ) -> PortCancel { {} }
}
