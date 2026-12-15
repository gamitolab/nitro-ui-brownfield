// Runtime lifecycle with several subscribers (`BrownfieldRuntimeListener`, `generation`).
// Uses the fake engine (`FakeEngine.swift`). Simulator; one test puts a block in a window.
// Not covered here, because it needs a real runtime: that `EngineImpl.destroyRuntime()` calls the JavaScript will-destroy observer
// synchronously before it drops the handlers. Run with the command in ios/Tests/README.md.
#if NUIB_UNIT_TESTS && DEBUG
import Foundation
import UIKit
import XCTest

@testable import NitroBrownfield

@MainActor
final class RuntimeLifecycleTests: XCTestCase {
  private var engine: FakeEngine!
  private var runtime: BrownfieldRuntime!
  private var recorder: ActivityRecorder!
  private var log: [String] = []

  override func setUp() async throws {
    log = []
    engine = FakeEngine()
    engine.log = { [unowned self] in self.log.append($0) }
    runtime = BrownfieldRuntime(engine: engine, notificationCenter: NotificationCenter())
    recorder = ActivityRecorder()
    recorder.log = { [unowned self] in self.log.append($0) }
    runtime.addListener(recorder)
  }

  private struct Boom: Error {}

  func test_generation_startsAtZero_andIncrementsPerRuntime() throws {
    XCTAssertEqual(runtime.generation, 0)
    runtime.configure(bundle: try makeFakeBundle(), bootPolicy: .eager)
    XCTAssertEqual(runtime.generation, 1)
    runtime.restart()
    XCTAssertEqual(runtime.generation, 2)
  }

  func test_restart_notifiesWillDestroyBeforeTheEngineDestroys_thenReadyWithTheNextGeneration() throws {
    runtime.configure(bundle: try makeFakeBundle(), bootPolicy: .eager)
    log.removeAll()
    runtime.restart()
    XCTAssertEqual(log, [
      "listener.willDestroy 1", "engine.destroyRuntime", "engine.createRuntime", "engine.runFile", "listener.ready 2",
    ])
  }

  func test_restart_unmountsLiveRootsBeforeWillDestroy() throws {
    // The documented order: detachForRuntimeReplacement (JS roots unmounted) -> willDestroy -> engine destroy.
    runtime.configure(bundle: try makeFakeBundle(), bootPolicy: .eager)
    let host = SurfaceHostView(descriptor: try SurfaceDescriptor(id: TestIds.a, name: "Points", props: [:]), runtime: runtime)
    host.frame = CGRect(x: 0, y: 0, width: 100, height: 100)
    let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    let screen = UIViewController()
    screen.view.addSubview(host)
    window.rootViewController = screen
    window.makeKeyAndVisible()
    spinMainRunLoop()
    XCTAssertEqual(host.state, .live)
    log.removeAll()
    runtime.restart()
    let unmount = try XCTUnwrap(log.firstIndex(of: "engine.unmount \(TestIds.a)"))
    let willDestroy = try XCTUnwrap(log.firstIndex(of: "listener.willDestroy 1"))
    XCTAssertLessThan(unmount, willDestroy)
    window.isHidden = true
  }

  func test_aLaterConfigure_notifiesWillDestroyOnce() throws {
    runtime.configure(bundle: try makeFakeBundle(), bootPolicy: .eager)
    runtime.configure(bundle: try makeFakeBundle(), bootPolicy: .eager)
    XCTAssertEqual(recorder.events, [.ready(1), .willDestroy(1), .ready(2)])
  }

  func test_aBootThatFailsAfterCreatingTheRuntime_notifiesWillDestroy_thenFails() throws {
    engine.evaluationError = Boom()
    runtime.configure(bundle: try makeFakeBundle(), bootPolicy: .eager)
    XCTAssertEqual(log, ["engine.createRuntime", "engine.runFile", "listener.willDestroy 1", "engine.destroyRuntime"])
    guard case .failed = runtime.state else { return XCTFail("state must be failed, is \(runtime.state)") }
    XCTAssertFalse(recorder.events.contains(.ready(1)))
  }

  func test_aStageTwoFailure_notifiesWillDestroy() throws {
    // `.embedded` with a missing file fails at stage 2, after stage 1 created the runtime.
    runtime.configure(bundle: .embedded(path: "missing-\(UUID().uuidString).hbc", bundle: .main), bootPolicy: .eager)
    XCTAssertEqual(recorder.events, [.willDestroy(1)])
    guard case .failed = runtime.state else { return XCTFail("state must be failed") }
  }

  func test_discardingAFailedRuntime_doesNotNotifyAgain() throws {
    engine.evaluationError = Boom()
    runtime.configure(bundle: try makeFakeBundle(), bootPolicy: .eager)
    XCTAssertEqual(recorder.events, [.willDestroy(1)])
    runtime.discardFailedRuntime()  // what a host's retry() does for a boot cause
    XCTAssertEqual(recorder.events, [.willDestroy(1)], "the failed runtime was already destroyed and announced")
  }

  func test_restartBeforeAnyBoot_doesNotNotifyWillDestroy() throws {
    runtime.configure(bundle: try makeFakeBundle(), bootPolicy: .lazy)  // nothing boots yet
    runtime.restart()  // tearDown with no runtime, then a first boot
    XCTAssertEqual(recorder.events, [.ready(1)])
  }

  func test_listeners_areMany_weak_andAddedOnce() throws {
    let second = ActivityRecorder()
    runtime.addListener(second)
    runtime.addListener(second)
    var released: ActivityRecorder? = ActivityRecorder()
    runtime.addListener(released!)
    weak var weakReleased = released
    released = nil
    XCTAssertNil(weakReleased, "the runtime holds listeners weakly")
    runtime.configure(bundle: try makeFakeBundle(), bootPolicy: .eager)
    runtime.restart()
    XCTAssertEqual(second.events, [.ready(1), .willDestroy(1), .ready(2)], "added twice, told once")
    XCTAssertEqual(recorder.events, second.events)
  }

  func test_removeListener_stopsIt() throws {
    runtime.removeListener(recorder)
    runtime.configure(bundle: try makeFakeBundle(), bootPolicy: .eager)
    XCTAssertEqual(recorder.events, [])
  }

  func test_theSingleObserverSlot_isUnchanged() throws {
    let observer = StateObserver()
    runtime.observer = observer
    runtime.configure(bundle: try makeFakeBundle(), bootPolicy: .eager)
    runtime.restart()
    XCTAssertEqual(observer.states.last, .ready)
    XCTAssertTrue(observer.states.contains(.notStarted))
    XCTAssertEqual(recorder.events, [.ready(1), .willDestroy(1), .ready(2)])
  }

  func test_callbacksRunInsideATransition_soCommandsFromThemAreDeferred() throws {
    let restarter = Restarter()
    runtime.addListener(restarter)
    runtime.configure(bundle: try makeFakeBundle(), bootPolicy: .eager)
    runtime.restart()
    XCTAssertTrue(recorder.insideTransition.allSatisfy { $0 })
    XCTAssertEqual(runtime.generation, 2, "the restart asked from willDestroy has not run inside the transition")
    spinMainRunLoop(0.1)
    XCTAssertEqual(runtime.generation, 3, "it ran on the next main turn")
  }
}

@MainActor private final class StateObserver: BrownfieldRuntimeObserver {
  var states: [RuntimeState] = []
  func runtime(_ runtime: BrownfieldRuntime, didChange state: RuntimeState) { states.append(state) }
  func runtime(_ runtime: BrownfieldRuntime, didFinishBoot report: BootReport) {}
}

/// Asks for one restart from the first `runtimeWillDestroy` it hears.
@MainActor private final class Restarter: BrownfieldRuntimeListener {
  private var asked = false
  func runtimeWillDestroy(_ runtime: BrownfieldRuntime, generation: UInt64) {
    guard !asked else { return }
    asked = true
    runtime.restart()
  }
}
#endif
