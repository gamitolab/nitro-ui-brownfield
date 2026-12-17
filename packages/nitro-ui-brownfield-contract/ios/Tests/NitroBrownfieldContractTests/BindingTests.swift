import XCTest
@testable import NitroBrownfieldContract

/// The binding to the base. The base's own types need UIKit, so the base-linked glue (`ios/Base`) is checked by
/// the iOS build; here the pure parts it relies on run against fakes of the base: the first-entry binder and
/// `BaseSignals`, fed the way `BaseListener` feeds it from `BrownfieldRuntimeListener`.
@MainActor
final class BindingTests: XCTestCase {
  // XCTest calls tearDown on the main thread, but only the macOS XCTest declares it main-actor isolated; Linux's does not.
  override func tearDown() {
    MainActor.assumeIsolated { ContractRuntime.firstEntryBinder = nil }
    super.tearDown()
  }

  func test_pureBuild_hasNoPlatformBinder() {
    XCTAssertNil(ContractRuntime.platformBinder)
  }

  /// An app that provides at launch, before the runtime exists, is bound by that first call; the binder runs once.
  func test_firstEntry_runsTheBinderOnce_beforeTheEntry() throws {
    _ = Env()
    ContractRuntime.unbindForTests()
    var binds = 0
    ContractRuntime.firstEntryBinder = {
      binds += 1
      ContractRuntime.bind(activity: FakeActivity(), lifecycle: FakeLifecycle())
    }
    let provider = HostGreeter("launch")
    XCTAssertNoThrow(try Contracts.provide(Greeter.self, provider))
    XCTAssertEqual(try Contracts.consume(Greeter.self).greet(name: "x"), "host:launch")
    XCTAssertEqual(binds, 1)
    XCTAssertTrue(ContractRuntime.shared.isBound)
  }

  /// The JS side's first entry (a generated adapter) binds the same way.
  func test_firstEntry_fromJS_runsTheBinder() throws {
    _ = Env()
    ContractRuntime.unbindForTests()
    ContractRuntime.firstEntryBinder = { ContractRuntime.bind(activity: FakeActivity(), lifecycle: FakeLifecycle()) }
    XCTAssertNoThrow(try ContractCore.checkConsume(Greeter.self, bundleHash: Greeter.hash))
    XCTAssertTrue(ContractRuntime.shared.isBound)
  }

  /// A consumed value is an entry too: its first `current` binds.
  func test_firstEntry_valueCurrent_runsTheBinder() throws {
    _ = Env()
    ContractRuntime.unbindForTests()
    let value = Contracts.consume(Greeter.self).count
    ContractRuntime.firstEntryBinder = {
      ContractRuntime.bind(activity: FakeActivity(), lifecycle: FakeLifecycle())
      _ = try? Contracts.provide(Greeter.self, HostGreeter("h", count: 7))
    }
    XCTAssertEqual(try value.current, 7)
    XCTAssertTrue(ContractRuntime.shared.isBound)
  }

  /// ... and so is its first `addListener`.
  func test_firstEntry_valueAddListener_runsTheBinder() {
    _ = Env()
    ContractRuntime.unbindForTests()
    let value = Contracts.consume(Greeter.self).count
    ContractRuntime.firstEntryBinder = { ContractRuntime.bind(activity: FakeActivity(), lifecycle: FakeLifecycle()) }
    let subscription = value.addListener { _ in }
    XCTAssertTrue(ContractRuntime.shared.isBound)
    subscription.remove()
  }

  func test_baseSignals_readsThroughTheBase_andFansOutInOrder() {
    var base: [String: SurfaceActivityState] = ["A": .init(isActive: true, activatedAt: 4)]
    var generation: UInt64 = 2
    let signals = BaseSignals(activity: { base[$0] }, generation: { generation })
    XCTAssertEqual(signals.activity(ofSurface: "A"), .init(isActive: true, activatedAt: 4))
    XCTAssertNil(signals.activity(ofSurface: "B"))
    XCTAssertEqual(signals.generation, 2)
    base["A"] = .init(isActive: false, activatedAt: 4)
    generation = 3
    XCTAssertEqual(signals.activity(ofSurface: "A")?.isActive, false)
    XCTAssertEqual(signals.generation, 3)

    var events: [String] = []
    let first = signals.observeActivityChanges { events.append("1:\($0)") }
    _ = signals.observeActivityChanges { events.append("2:\($0)") }
    _ = signals.observeLifecycle(willDestroy: { events.append("destroy:\($0)") }, didBecomeReady: { events.append("ready:\($0)") })
    signals.surfaceChanged("A")
    first()
    signals.surfaceChanged("B")
    signals.runtimeWillDestroy(3)
    signals.runtimeDidBecomeReady(4)
    XCTAssertEqual(events, ["1:A", "2:A", "2:B", "destroy:3", "ready:4"])
  }

  /// The runtime bound to `BaseSignals`: resolution rule 2 follows the base's activation order, and the base's
  /// "will destroy" drops the React lines of that generation.
  func test_runtimeBoundToBaseSignals_routesByBaseActivity_andDropsOnWillDestroy() throws {
    let env = Env()
    var base: [String: SurfaceActivityState] = [:]
    var generation: UInt64 = 1
    let signals = BaseSignals(activity: { base[$0] }, generation: { generation })
    ContractRuntime.bind(activity: signals, lifecycle: signals)
    env.host("h")
    try env.react("s1", scope: "S1")
    try env.react("s2", scope: "S2")
    base["S1"] = .init(isActive: true, activatedAt: 7)
    base["S2"] = .init(isActive: true, activatedAt: 5)
    signals.surfaceChanged("S1")
    XCTAssertEqual(try env.any.greet(name: "x"), "react:s1")
    base["S1"] = .init(isActive: false, activatedAt: 7)
    signals.surfaceChanged("S1")
    XCTAssertEqual(try env.any.greet(name: "x"), "react:s2")
    signals.runtimeWillDestroy(1)
    generation = 2
    XCTAssertEqual(try env.any.greet(name: "x"), "host:h")
    XCTAssertEqual(env.runtime.lines.count, 1)
  }
}
