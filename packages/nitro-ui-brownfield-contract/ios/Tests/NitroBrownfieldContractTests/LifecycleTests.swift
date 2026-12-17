import XCTest
@testable import NitroBrownfieldContract

/// Runtime lifecycle and the thread rule.
@MainActor
final class LifecycleTests: XCTestCase {
  func test_willDestroy_dropsAllReactLines_keepsHostLines() throws {
    let env = Env()
    env.host("h")
    try env.react("s1", scope: "S1")
    try env.react("module", scope: nil)
    _ = try? ContractCore.provideFromJS(Greeter.self, bundleHash: "old", functions: reactFunctions("old"), scope: "S2", enabled: true)
    XCTAssertEqual(env.runtime.lines.count, 4)
    env.lifecycle.fireWillDestroy()
    XCTAssertEqual(env.runtime.lines.count, 1)
    XCTAssertFalse(env.runtime.lines[0].isReact)
    XCTAssertEqual(try env.any.greet(name: "x"), "host:h")
  }

  func test_staleGenerationLine_failsRuntimeGone_withoutCalling() async throws {
    let env = Env()
    try env.react("old", scope: nil)
    env.lifecycle.generation = 2  // a new runtime, and no will-destroy seen
    XCTAssertReason(try env.any.greet(name: "x"), .runtimeGone)
    let promise = await reasonOf { _ = try await env.any.fetch() }
    XCTAssertEqual(promise, .runtimeGone)
    XCTAssertReason(try env.any.ping(), .runtimeGone)
    XCTAssertEqual(env.log, [])
  }

  func test_willDestroy_dropsJSListenersInRelays() throws {
    let env = Env()
    env.host("h", count: 1)
    let native = env.any.count.addListener { _ in }
    let js = env.any.count.addJSListener { _ in }
    let relay = try XCTUnwrap(env.runtime.relayFor(RelayKey(contract: Greeter.name, member: "count", target: .anyProvider)))
    XCTAssertEqual(relay.listenerCount(.js), 1)
    env.lifecycle.fireWillDestroy()
    XCTAssertEqual(relay.listenerCount(.js), 0)
    XCTAssertEqual(relay.listenerCount(.native), 1)
    _ = (native, js)
  }

  func test_willDestroy_stopsReactValuesWithoutCallingJS() throws {
    let env = Env()
    let jsValue = FakeJSValue(1)
    try env.react("r", scope: nil, value: jsValue)
    XCTAssertEqual(try env.any.count.current, 1)
    env.lifecycle.fireWillDestroy()
    XCTAssertEqual(jsValue.removes, 0)
    XCTAssertTrue(env.runtime.lines.isEmpty)
  }

  func test_willDestroy_laterCalls_failRuntimeGone() throws {
    let env = Env()
    try env.react("r", scope: "S1")
    env.activity.set("S1", active: true, at: 5)
    env.lifecycle.fireWillDestroy()
    XCTAssertReason(try env.any.greet(name: "x"), .runtimeGone)
    XCTAssertReason(try env.named("S1").greet(name: "x"), .runtimeGone)
    XCTAssertReason(try env.named("S2").greet(name: "x"), .notProvidedHere(id: "S2"))
    env.lifecycle.fireReady(2)
    XCTAssertReason(try env.any.greet(name: "x"), .noProvider)
    XCTAssertEqual(env.log, [])
  }

  func test_runtimeReady_hostRegistrationSurvives_newReactLineAnswers() throws {
    let env = Env()
    env.host("h")
    try env.react("r1", scope: "S1")
    env.activity.set("S1", active: true, at: 5)
    env.lifecycle.fireWillDestroy()
    env.lifecycle.fireReady(2)
    XCTAssertEqual(try env.any.greet(name: "x"), "host:h")
    try env.react("r2", scope: "S1")
    XCTAssertEqual(try env.any.greet(name: "x"), "react:r2")
  }

  // MARK: Threads

  func test_syncReactCall_offMain_throwsWrongThread_beforeJS() async throws {
    let env = Env()
    try env.react("r", scope: nil)
    env.host("h")
    let done = expectation(description: "background call returned")
    let outcome = UncheckedBox(ResultBox())
    Thread.detachNewThread {
      do {
        _ = try ContractCall.sync(Greeter.self, member: "greet", .anyProvider,
          host: { $0.greet(name: "x") },
          js: { try $0.greet("x") })
        outcome.value.text = "returned"
      } catch let error as ContractError {
        outcome.value.reason = error.reason
      } catch {
        outcome.value.text = "\(error)"
      }
      done.fulfill()
    }
    await fulfillment(of: [done], timeout: 5)
    XCTAssertEqual(outcome.value.reason, .wrongThread)
    XCTAssertNil(outcome.value.text)
    XCTAssertEqual(env.log, [])
  }

  func test_voidCall_offMain_hopsToMain() async throws {
    let env = Env()
    try env.react("r", scope: nil)
    let returned = expectation(description: "returned on the background thread")
    let ran = expectation(description: "provider ran on main")
    Thread.detachNewThread {
      try? ContractCall.void(Greeter.self, member: "ping", .anyProvider,
        host: { $0.ping() },
        js: { f in
          XCTAssertTrue(Thread.isMainThread)
          try f.ping()
          ran.fulfill()
        })
      returned.fulfill()
    }
    await fulfillment(of: [returned, ran], timeout: 5, enforceOrder: true)
    XCTAssertEqual(env.log, ["react:r:ping"])
  }

  func test_valueCurrent_offMain_throwsWrongThread() async throws {
    let env = Env()
    env.host("h", count: 1)
    let value = UncheckedBox(env.any.count)
    let done = expectation(description: "background read returned")
    let outcome = UncheckedBox(ResultBox())
    Thread.detachNewThread {
      do { _ = try value.value.currentFromAnyThread() } catch let error as ContractError { outcome.value.reason = error.reason } catch {}
      done.fulfill()
    }
    await fulfillment(of: [done], timeout: 5)
    XCTAssertEqual(outcome.value.reason, .wrongThread)
  }
}

extension LifecycleTests {
  func test_valueCurrent_fromDetachedTask_awaitsMain() async throws {
    let env = Env()
    env.host("h", count: 4)
    let value = env.any.count
    let read = try await Task.detached { try await value.current }.value
    XCTAssertEqual(read, 4)
  }

  /// Kotlin's case (`test_bind_keepsLinesProvidedBefore`): a line provided before a second `bind` survives it; the
  /// new ports drive routing and lifecycle; the old ports no longer reach the runtime. Providing while unbound fails,
  /// so the first line is provided on the bound test runtime.
  func test_bind_keepsLinesProvidedBefore() throws {
    let env = Env()
    env.host("early")
    let hostCalls = { env.log.filter { $0 == "host:early:greet" }.count }
    let activity = FakeActivity()
    let lifecycle = FakeLifecycle()
    let rebound = ContractRuntime.bind(activity: activity, lifecycle: lifecycle)
    XCTAssertTrue(rebound === env.runtime)
    XCTAssertEqual(try env.any.greet(name: "x"), "host:early")
    XCTAssertEqual(hostCalls(), 1)
    try env.react("s1", scope: "S1")
    activity.set("S1", active: true, at: 3)
    XCTAssertEqual(try env.any.greet(name: "x"), "react:s1")
    lifecycle.fireWillDestroy()
    XCTAssertEqual(try env.any.greet(name: "x"), "host:early")
    XCTAssertEqual(hostCalls(), 2)
    env.activity.set("S1", active: true, at: 9)  // the old port no longer reaches the runtime
    XCTAssertEqual(env.activity.observerCount, 0)
    XCTAssertEqual(env.runtime.lines.count, 1)
  }

  /// While unbound every entry point fails with `.runtimeGone` and a "not bound" sentence, like Kotlin
  /// (`unbound_runtime_fails_runtime_gone`) and JS. Nothing is added to the list.
  func test_unbound_runtime_fails_runtime_gone() async throws {
    let env = Env()
    ContractRuntime.unbindForTests()
    func assertNotBound(_ body: () throws -> Void, file: StaticString = #filePath, line: UInt = #line) {
      do {
        try body()
        XCTFail("expected runtimeGone", file: file, line: line)
      } catch let error as ContractError {
        XCTAssertEqual(error.reason, .runtimeGone, file: file, line: line)
        XCTAssertTrue(error.message.contains("not bound"), error.message, file: file, line: line)
        XCTAssertTrue(error.description.contains("not bound"), file: file, line: line)
      } catch {
        XCTFail("expected ContractError, got \(error)", file: file, line: line)
      }
    }
    assertNotBound { _ = try Contracts.provide(Greeter.self, HostGreeter("h")) }
    assertNotBound { _ = try Contracts.consume(Greeter.self).greet(name: "x") }
    assertNotBound { _ = try Contracts.consume(Greeter.self).ping() }
    assertNotBound { _ = try Contracts.consume(Greeter.self).count.current }
    assertNotBound { try ContractCore.checkConsume(Greeter.self, bundleHash: Greeter.hash) }
    assertNotBound { _ = try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: reactFunctions("r"), scope: nil, enabled: true) }
    let promise = await reasonOf { _ = try await Contracts.consume(Greeter.self).fetch() }
    XCTAssertEqual(promise, .runtimeGone)
    XCTAssertEqual(ContractRuntime.shared.lines.count, 0)
    XCTAssertEqual(env.log, [])
  }
}

final class ResultBox: @unchecked Sendable {
  var reason: ContractError.Reason?
  var text: String?
}
