// `restart()` and a replacing `configure` called while JavaScript is on the stack (host code that a
// JavaScript call reached) wait for the next main run-loop turn; outside JavaScript they run before they return, as
// documented. The engine says which case applies (`Engine.isInsideJavaScriptEntry`); here the fake engine answers.
// Not covered here: how the core's `EngineImpl` knows (`ios/JavaScriptEntryProbe.swift`), which needs a real runtime.
// Run with the command in ios/Tests/README.md.
#if NUIB_UNIT_TESTS && DEBUG
import Foundation
import XCTest

@testable import NitroBrownfield

@MainActor
final class RestartInsideJavaScriptTests: XCTestCase {
  private var engine: FakeEngine!
  private var runtime: BrownfieldRuntime!
  private var recorder: ActivityRecorder!
  private var log: [String] = []

  private let replaced = [
    "listener.willDestroy 1", "engine.destroyRuntime", "engine.createRuntime", "engine.runFile", "listener.ready 2",
  ]

  override func setUp() async throws {
    log = []
    engine = FakeEngine()
    engine.log = { [unowned self] in self.log.append($0) }
    runtime = BrownfieldRuntime(engine: engine, notificationCenter: NotificationCenter())
    recorder = ActivityRecorder()
    recorder.log = { [unowned self] in self.log.append($0) }
    runtime.addListener(recorder)
    runtime.configure(bundle: try makeFakeBundle(), bootPolicy: .eager)
    log.removeAll()
  }

  func test_restart_insideAJavaScriptEntry_destroysNothingInThatCall_andRestartsOnTheNextTurn() throws {
    engine.isInsideJavaScriptEntry = true
    runtime.restart()
    XCTAssertEqual(log, [], "nothing is torn down while JavaScript is on the stack")
    XCTAssertEqual(runtime.generation, 1)
    engine.isInsideJavaScriptEntry = false  // the JavaScript call returned
    spinMainRunLoop(0.1)
    XCTAssertEqual(log, replaced)
    XCTAssertEqual(runtime.generation, 2)
  }

  func test_aReplacingConfigure_insideAJavaScriptEntry_destroysNothingInThatCall_andReplacesOnTheNextTurn() throws {
    engine.isInsideJavaScriptEntry = true
    runtime.configure(bundle: try makeFakeBundle(), bootPolicy: .eager)
    XCTAssertEqual(log, [], "nothing is torn down while JavaScript is on the stack")
    XCTAssertEqual(runtime.generation, 1)
    engine.isInsideJavaScriptEntry = false
    spinMainRunLoop(0.1)
    XCTAssertEqual(log, replaced)
    XCTAssertEqual(runtime.generation, 2)
  }

  func test_restart_outsideJavaScript_stillRunsBeforeItReturns() {
    engine.isInsideJavaScriptEntry = false
    runtime.restart()
    XCTAssertEqual(log, replaced)
    XCTAssertEqual(runtime.generation, 2)
  }

  func test_aReplacingConfigure_outsideJavaScript_stillRunsBeforeItReturns() throws {
    engine.isInsideJavaScriptEntry = false
    runtime.configure(bundle: try makeFakeBundle(), bootPolicy: .eager)
    XCTAssertEqual(log, replaced)
    XCTAssertEqual(runtime.generation, 2)
  }
}
#endif
