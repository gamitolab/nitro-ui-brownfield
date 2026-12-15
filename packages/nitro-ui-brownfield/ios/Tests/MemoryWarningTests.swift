// Unit tests of the memory warning the runtime observes (issue #18). Run with the command in
// ios/Tests/README.md. Behind NUIB_UNIT_TESTS for the reason given in DevelopmentServerSourceTests.swift.
#if NUIB_UNIT_TESTS && DEBUG
import Foundation
import UIKit
import XCTest

@testable import NitroBrownfield

/// An engine that boots nothing and counts the collections it is asked for.
@MainActor private final class CountingEngine: Engine {
  weak var reports: (any EngineReports)?
  var collections = 0
  var hasSurfaceHandlers: Bool { false }
  var development: (any EngineDevelopment)? { nil }
  var isInsideJavaScriptEntry: Bool { false }

  func createRuntime(resolvingFilesIn bundle: Bundle?) {}
  func prepareJavaScript(fromFile path: String) throws {}
  func runPreparedJavaScript() throws {}
  func runJavaScript(fromFileURL fileURL: URL, sourceURL: URL) throws {}
  func destroyRuntime() {}
  func handleMemoryPressure() { collections += 1 }
  func makeSurfaceController() throws -> any EngineSurfaceController { throw CocoaError(.featureUnsupported) }
  func mount(surfaceId: String, name: String, propsJson: String, in controller: any EngineSurfaceController) throws {}
  func update(surfaceId: String, propsJson: String) throws {}
  func unmount(surfaceId: String) throws {}
  func sendSurfaceActivity(surfaceId: String, isActive: Bool) {}
}

@MainActor final class MemoryWarningTests: XCTestCase {
  private let center = NotificationCenter()
  private let engine = CountingEngine()

  private func warn() {
    center.post(name: UIApplication.didReceiveMemoryWarningNotification, object: nil)
  }

  func testAMemoryWarningAsksABootedRuntimeToCollect() {
    let runtime = BrownfieldRuntime(engine: engine, notificationCenter: center)
    runtime.configure(bundle: .scripts([]), bootPolicy: .eager)
    XCTAssertEqual(runtime.state, .ready)

    warn()
    XCTAssertEqual(engine.collections, 1)
    warn()
    XCTAssertEqual(engine.collections, 2)
  }

  func testAMemoryWarningBeforeTheFirstBootCollectsNothing() {
    let runtime = BrownfieldRuntime(engine: engine, notificationCenter: center)
    warn()
    runtime.configure(bundle: .scripts([]), bootPolicy: .lazy)
    XCTAssertEqual(runtime.state, .notStarted)
    warn()
    XCTAssertEqual(engine.collections, 0)
  }

  func testAMemoryWarningAfterAFailedBootCollectsNothing() {
    let runtime = BrownfieldRuntime(engine: engine, notificationCenter: center)
    let missing = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("nuib-no-such-bundle-\(UUID()).js")
    runtime.configure(bundle: .file(missing), bootPolicy: .eager)
    guard case .failed = runtime.state else { return XCTFail("expected a failed boot, got \(runtime.state)") }

    warn()
    XCTAssertEqual(engine.collections, 0)
  }

  func testOnlyTheMemoryWarningNotificationCollects() {
    let runtime = BrownfieldRuntime(engine: engine, notificationCenter: center)
    runtime.configure(bundle: .scripts([]), bootPolicy: .eager)
    center.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
    XCTAssertEqual(engine.collections, 0)
    _ = runtime
  }
}
#endif
