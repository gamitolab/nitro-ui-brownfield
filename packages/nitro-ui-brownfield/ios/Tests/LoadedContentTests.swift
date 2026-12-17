// Unit tests of where a boot's JavaScript came from (issue #16). Run with the command in ios/Tests/README.md.
// Behind NUIB_UNIT_TESTS for the reason given in DevelopmentServerSourceTests.swift.
#if NUIB_UNIT_TESTS && DEBUG
import Foundation
import UIKit
import XCTest

@testable import NitroBrownfield

/// An engine that boots nothing, so a configuration can be applied and its report read.
@MainActor private final class QuietEngine: Engine {
  weak var reports: (any EngineReports)?
  var hasSurfaceHandlers: Bool { false }
  var development: (any EngineDevelopment)? { nil }
  var isInsideJavaScriptEntry: Bool { false }

  func createRuntime(resolvingFilesIn bundle: Bundle?) {}
  func prepareJavaScript(fromFile path: String) throws {}
  func runPreparedJavaScript() throws {}
  func runJavaScript(fromFileURL fileURL: URL, sourceURL: URL) throws {}
  func destroyRuntime() {}
  func handleMemoryPressure() {}
  func makeSurfaceController() throws -> any EngineSurfaceController { throw CocoaError(.featureUnsupported) }
  func mount(surfaceId: String, name: String, propsJson: String, in controller: any EngineSurfaceController) throws {}
  func update(surfaceId: String, propsJson: String) throws {}
  func unmount(surfaceId: String) throws {}
  func sendSurfaceActivity(surfaceId: String, isActive: Bool) {}
}

@MainActor final class LoadedContentTests: XCTestCase {
  private let server = URL(string: "http://127.0.0.1:8081")!

  private func runtime() -> BrownfieldRuntime {
    BrownfieldRuntime(engine: QuietEngine(), notificationCenter: NotificationCenter())
  }

  func testNothingIsLoadedBeforeTheFirstBoot() {
    let runtime = runtime()
    XCTAssertNil(runtime.loadedContent)
    runtime.configure(bundle: .scripts([]), bootPolicy: .lazy)
    XCTAssertNil(runtime.loadedContent, "a lazy configuration has not booted yet")
  }

  func testTheBundleTheAppConfiguredIsEmbedded() {
    let runtime = runtime()
    runtime.configure(bundle: .scripts([]), bootPolicy: .eager)
    XCTAssertEqual(runtime.state, .ready)
    XCTAssertEqual(runtime.loadedContent, .embedded)
    XCTAssertEqual(runtime.lastBootReport?.loadedContent, .embedded)
  }

  func testScriptsOfADevelopmentServerNameTheServer() {
    let runtime = runtime()
    runtime.applyConfiguration(bundle: .scripts([]), bootPolicy: .eager, content: .developmentServer(server))
    XCTAssertEqual(runtime.loadedContent, .developmentServer(server))
    XCTAssertEqual(runtime.lastBootReport?.loadedContent, .developmentServer(server))
  }

  func testTheBundleUsedBecauseTheServerDidNotAnswerNamesTheServer() {
    let runtime = runtime()
    runtime.applyConfiguration(bundle: .scripts([]), bootPolicy: .eager, content: .embeddedAfterServerFailure(server))
    XCTAssertEqual(runtime.loadedContent, .embeddedAfterServerFailure(server))
  }

  func testALaterConfigurationReplacesWhatWasLoaded() {
    let runtime = runtime()
    runtime.applyConfiguration(bundle: .scripts([]), bootPolicy: .eager, content: .embeddedAfterServerFailure(server))
    // The notice's Retry reaches the server: the runtime boots again from its scripts.
    runtime.applyConfiguration(bundle: .scripts([]), bootPolicy: .eager, content: .developmentServer(server))
    XCTAssertEqual(runtime.loadedContent, .developmentServer(server))
    runtime.configure(bundle: .scripts([]), bootPolicy: .eager)
    XCTAssertEqual(runtime.loadedContent, .embedded)
  }
}
#endif
