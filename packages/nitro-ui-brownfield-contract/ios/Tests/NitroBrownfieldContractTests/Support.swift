import Foundation
import XCTest
@testable import NitroBrownfieldContract

// A hand-written contract with the shape the generator emits (test/fixtures/golden/samples/swift/facade): one member
// of each kind. The goldens themselves are type-checked against this module in SourceCheckTests.

enum Greeter: Contract {
  typealias Provider = any GreeterProvider
  typealias Consumer = GreeterConsumer
  typealias Functions = GreeterFunctions
  static let name = "Greeter"
  static let hash = "binary-hash-greeter"
  static func consumer(_ target: ConsumerTarget) -> GreeterConsumer { GreeterConsumer(target) }
}

@MainActor
protocol GreeterProvider: AnyObject {
  func greet(name: String) -> String
  func fetch() async throws -> Int
  func ping()
  var count: ProvidedValue<Double> { get }
}

@MainActor
struct GreeterConsumer: Sendable {
  let target: ConsumerTarget

  nonisolated init(_ target: ConsumerTarget) {
    self.target = target
  }

  func greet(name: String) throws -> String {
    try ContractCall.sync(Greeter.self, member: "greet", target,
      host: { $0.greet(name: name) },
      js: { try $0.greet(name) })
  }

  func fetch() async throws -> Int {
    try await ContractCall.promise(Greeter.self, member: "fetch", target,
      host: { try await $0.fetch() },
      js: { try await $0.fetch() })
  }

  func ping() throws {
    try ContractCall.void(Greeter.self, member: "ping", target,
      host: { $0.ping() },
      js: { try $0.ping() })
  }

  var count: ConsumedValue<Double> {
    ContractCall.value(Greeter.self, member: "count", target,
      host: { $0.count },
      js: { $0.count })
  }
}

struct GreeterFunctions: Sendable {
  let greet: @MainActor (String) throws -> String
  let fetch: @Sendable () async throws -> Int
  let ping: @Sendable () throws -> Void
  let count: JSValueSource<Double>
}

/// A contract whose value member is optional (`Value<string | undefined>`).
enum Maybe: Contract {
  typealias Provider = any MaybeProvider
  typealias Consumer = MaybeConsumer
  typealias Functions = MaybeFunctions
  static let name = "Maybe"
  static let hash = "binary-hash-maybe"
  static func consumer(_ target: ConsumerTarget) -> MaybeConsumer { MaybeConsumer(target) }
}

@MainActor
protocol MaybeProvider: AnyObject {
  var note: ProvidedValue<String?> { get }
}

@MainActor
struct MaybeConsumer: Sendable {
  let target: ConsumerTarget
  nonisolated init(_ target: ConsumerTarget) { self.target = target }

  var note: ConsumedValue<String?> {
    ContractCall.value(Maybe.self, member: "note", target, host: { $0.note }, js: { $0.note })
  }
}

struct MaybeFunctions: Sendable {
  let note: JSValueSource<String?>
}

@MainActor
final class HostMaybe: MaybeProvider {
  let note = ProvidedValue<String?>(nil)
}

final class FakeJSNote: @unchecked Sendable {
  var value: String?
  var listeners: [(String?) -> Void] = []
  init(_ value: String?) { self.value = value }
  func push(_ newValue: String?) { value = newValue; for listener in listeners { listener(newValue) } }
  func source() -> JSValueSource<String?> {
    ContractCore.jsValue(Maybe.self, member: "note",
      read: { [self] in value },
      subscribe: { [self] onChange in listeners.append(onChange); return {} })
  }
}

// MARK: - Call log

/// Every provider call appends "<side>:<label>:<member>".
@MainActor
final class CallLog {
  static let shared = CallLog()
  var entries: [String] = []
}

@MainActor
final class HostGreeter: GreeterProvider {
  let label: String
  let count: ProvidedValue<Double>

  init(_ label: String, count: Double = 0) {
    self.label = label
    self.count = ProvidedValue(count)
  }

  func greet(name: String) -> String {
    CallLog.shared.entries.append("host:\(label):greet")
    return "host:\(label)"
  }

  func fetch() async throws -> Int {
    CallLog.shared.entries.append("host:\(label):fetch")
    return 1
  }

  func ping() {
    CallLog.shared.entries.append("host:\(label):ping")
  }
}

/// What JavaScript would hold for one React value member: the value, its listeners, and counters.
final class FakeJSValue: @unchecked Sendable {
  var value: Double
  var listeners: [Int: (Double) -> Void] = [:]
  var reads = 0
  var subscribes = 0
  var removes = 0
  private var next = 0

  init(_ value: Double) { self.value = value }

  func push(_ newValue: Double) {
    value = newValue
    for listener in listeners.values { listener(newValue) }
  }

  func source() -> JSValueSource<Double> {
    ContractCore.jsValue(Greeter.self, member: "count",
      read: { [self] in reads += 1; return value },
      subscribe: { [self] onChange in
        subscribes += 1
        next += 1
        let id = next
        listeners[id] = onChange
        return { [self] in removes += 1; listeners[id] = nil }
      })
  }
}

struct FakeNitroError: Error, CustomStringConvertible {
  let description: String
}

/// The closures a React provider labelled `label` would give, as the generated adapter builds them.
func reactFunctions(_ label: String, value: FakeJSValue = FakeJSValue(0), failWith: String? = nil) -> GreeterFunctions {
  GreeterFunctions(
    greet: { _ in
      CallLog.shared.entries.append("react:\(label):greet")
      if let failWith { throw ContractCore.providerFailed(Greeter.self, member: "greet", FakeNitroError(description: failWith)) }
      return "react:\(label)"
    },
    fetch: {
      await MainActor.run { CallLog.shared.entries.append("react:\(label):fetch") }
      if let failWith { throw ContractCore.providerFailed(Greeter.self, member: "fetch", FakeNitroError(description: failWith)) }
      return 2
    },
    ping: {
      MainActor.assumeIsolated { CallLog.shared.entries.append("react:\(label):ping") }
    },
    count: value.source()
  )
}

// MARK: - Fake ports

@MainActor
final class FakeActivity: SurfaceActivitySource {
  var states: [String: SurfaceActivityState] = [:]
  private var observers: [Int: @MainActor (String) -> Void] = [:]
  private var next = 0

  func activity(ofSurface id: String) -> SurfaceActivityState? { states[id] }

  func observeActivityChanges(_ onChange: @escaping @MainActor (String) -> Void) -> PortCancel {
    next += 1
    let id = next
    observers[id] = onChange
    return { [weak self] in self?.observers[id] = nil }
  }

  var observerCount: Int { observers.count }

  func set(_ id: String, active: Bool, at activatedAt: UInt64) {
    states[id] = SurfaceActivityState(isActive: active, activatedAt: activatedAt)
    for observer in observers.values { observer(id) }
  }
}

@MainActor
final class FakeLifecycle: RuntimeLifecycleSource {
  var generation: UInt64 = 1
  private var willDestroy: [Int: @MainActor (UInt64) -> Void] = [:]
  private var ready: [Int: @MainActor (UInt64) -> Void] = [:]
  private var next = 0

  func observeLifecycle(
    willDestroy: @escaping @MainActor (UInt64) -> Void,
    didBecomeReady: @escaping @MainActor (UInt64) -> Void
  ) -> PortCancel {
    next += 1
    let id = next
    self.willDestroy[id] = willDestroy
    ready[id] = didBecomeReady
    return { [weak self] in self?.willDestroy[id] = nil; self?.ready[id] = nil }
  }

  func fireWillDestroy() {
    for observer in willDestroy.values { observer(generation) }
  }

  func fireReady(_ generation: UInt64) {
    self.generation = generation
    for observer in ready.values { observer(generation) }
  }
}

/// Something with an id, as the base's surface hosts are (`ios/Base/ExplicitFormHosts.swift`).
@MainActor
final class FakeScreen: ContractSurface {
  let contractSurfaceId: String
  init(_ id: String) { contractSurfaceId = id }
}

// MARK: - Environment

/// A fresh runtime bound to fake ports, and helpers to add lines.
@MainActor
final class Env {
  let activity = FakeActivity()
  let lifecycle = FakeLifecycle()
  let runtime: ContractRuntime

  init() {
    runtime = ContractRuntime.resetShared(activity: activity, lifecycle: lifecycle)
    CallLog.shared.entries = []
  }

  var log: [String] { CallLog.shared.entries }

  @discardableResult
  func react(_ label: String, scope: String?, enabled: Bool = true, value: FakeJSValue = FakeJSValue(0)) throws -> Provision {
    try ContractCore.provideFromJS(Greeter.self, bundleHash: Greeter.hash, functions: reactFunctions(label, value: value), scope: scope, enabled: enabled)
  }

  @discardableResult
  func host(_ label: String, count: Double = 0) -> (Provision, HostGreeter) {
    let provider = HostGreeter(label, count: count)
    return (try! Contracts.provide(Greeter.self, provider), provider)
  }

  var any: GreeterConsumer { Contracts.consume(Greeter.self) }
  func named(_ id: String) -> GreeterConsumer { FakeScreen(id).consume(Greeter.self) }
}

func XCTAssertReason<T>(_ expression: @autoclosure () throws -> T, _ reason: ContractError.Reason, file: StaticString = #filePath, line: UInt = #line) {
  do {
    _ = try expression()
    XCTFail("expected \(reason), nothing thrown", file: file, line: line)
  } catch let error as ContractError {
    XCTAssertEqual(error.reason, reason, file: file, line: line)
  } catch {
    XCTFail("expected ContractError \(reason), got \(error)", file: file, line: line)
  }
}

@MainActor
func reasonOf(_ body: @MainActor () async throws -> Void) async -> ContractError.Reason? {
  do { try await body(); return nil } catch let error as ContractError { return error.reason } catch { return nil }
}
