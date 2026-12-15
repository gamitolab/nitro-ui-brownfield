// A `BrownfieldRuntimeListener` that records what it hears, for RuntimeLifecycleTests and SurfaceActivityHostTests.
// Run with the command in ios/Tests/README.md.
#if NUIB_UNIT_TESTS && DEBUG
import XCTest

@testable import NitroBrownfield

/// Records listener callbacks, and whether each ran inside a library transition.
@MainActor final class ActivityRecorder: BrownfieldRuntimeListener {
  enum Event: Equatable {
    case activity(String, SurfaceActivity?)
    case willDestroy(UInt64)
    case ready(UInt64)
  }

  var events: [Event] = []
  var insideTransition: [Bool] = []
  var log: (String) -> Void = { _ in }

  func runtime(_ runtime: BrownfieldRuntime, surface id: String, didChange activity: SurfaceActivity?) {
    events.append(.activity(id, activity))
    insideTransition.append(Commands.inTransition)
  }

  func runtimeWillDestroy(_ runtime: BrownfieldRuntime, generation: UInt64) {
    events.append(.willDestroy(generation))
    insideTransition.append(Commands.inTransition)
    log("listener.willDestroy \(generation)")
  }

  func runtimeDidBecomeReady(_ runtime: BrownfieldRuntime, generation: UInt64) {
    events.append(.ready(generation))
    insideTransition.append(Commands.inTransition)
    log("listener.ready \(generation)")
  }
}
#endif
