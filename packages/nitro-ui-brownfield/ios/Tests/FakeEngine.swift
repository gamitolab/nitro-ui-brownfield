// A fake of the facade's `Engine` for the facade's unit tests, passed to `BrownfieldRuntime(engine:notificationCenter:)`.
// Records every engine call in order; boots succeed unless told otherwise. Run with the command in ios/Tests/README.md.
// Behind NUIB_UNIT_TESTS for the reason given in DevelopmentServerSourceTests.swift.
#if NUIB_UNIT_TESTS && DEBUG
import Foundation
import UIKit
import XCTest

@testable import NitroBrownfield

/// Records every call in order; boots succeed unless told otherwise.
@MainActor final class FakeEngine: Engine {
  enum Call: Equatable {
    case createRuntime
    case prepare
    case runPrepared
    case runFile
    case destroyRuntime
    case mount(String)
    case unmount(String)
    case sendActivity(String, Bool)
  }

  weak var reports: (any EngineReports)?
  /// Shared with the runtime listeners of a test, so engine calls and notifications land in one ordered log.
  var log: (String) -> Void = { _ in }
  private(set) var calls: [Call] = []
  /// Throws from stage 3 when set.
  var evaluationError: (any Error)?
  /// The app bundle installed its handlers; set by a successful evaluation, cleared by create and destroy.
  private(set) var hasSurfaceHandlers = false
  var development: (any EngineDevelopment)? { nil }
  /// What the engine answers when the facade asks whether JavaScript is on the stack.
  var isInsideJavaScriptEntry = false

  func createRuntime(resolvingFilesIn bundle: Bundle?) {
    hasSurfaceHandlers = false
    record(.createRuntime, "engine.createRuntime")
  }

  func prepareJavaScript(fromFile path: String) throws { record(.prepare, "engine.prepare") }

  func runPreparedJavaScript() throws {
    record(.runPrepared, "engine.runPrepared")
    if let evaluationError { throw evaluationError }
    hasSurfaceHandlers = true
  }

  func runJavaScript(fromFileURL fileURL: URL, sourceURL: URL) throws {
    record(.runFile, "engine.runFile")
    if let evaluationError { throw evaluationError }
    hasSurfaceHandlers = true
  }

  func destroyRuntime() {
    hasSurfaceHandlers = false
    record(.destroyRuntime, "engine.destroyRuntime")
  }

  func handleMemoryPressure() {}

  func makeSurfaceController() throws -> any EngineSurfaceController { FakeSurfaceController() }

  func mount(surfaceId: String, name: String, propsJson: String, in controller: any EngineSurfaceController) throws {
    record(.mount(surfaceId), "engine.mount \(surfaceId)")
    // Like the app bundle with a synchronous first render: the first commit reports ready inside the mount call.
    reports?.engineReportedReady(surfaceId: surfaceId)
  }

  func update(surfaceId: String, propsJson: String) throws {}

  func unmount(surfaceId: String) throws { record(.unmount(surfaceId), "engine.unmount \(surfaceId)") }

  func sendSurfaceActivity(surfaceId: String, isActive: Bool) {
    record(.sendActivity(surfaceId, isActive), "engine.sendActivity \(surfaceId) \(isActive)")
  }

  private func record(_ call: Call, _ line: String) {
    calls.append(call)
    log(line)
  }
}

final class FakeSurfaceController: EngineSurfaceController {
  let viewController = UIViewController()
}

/// An embedded bundle the fake engine "evaluates": the facade checks that the file exists before stage 2.
@MainActor func makeFakeBundle() throws -> BundleSource {
  let directory = FileManager.default.temporaryDirectory.appendingPathComponent("nitro-ui-brownfield-tests-\(UUID().uuidString)")
  try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
  let file = directory.appendingPathComponent("app.js")
  try Data("// fake".utf8).write(to: file)
  return .file(file)
}

/// Descriptor ids must be version-4 UUIDs (`SurfaceDescriptor.isValidId`).
enum TestIds {
  static let a = "3f0c0d3e-6a55-4a8f-9c43-0c7e3b7f2a10"
  static let b = "0b9a7d64-2f3c-4e1a-8b5d-6c7e8f9a0b1c"
  static let card = "6d1e2f30-4a5b-4c6d-8e7f-90a1b2c3d4e5"
  static let block = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f2a3b4c5d"
}

/// Lets UIKit finish appearance transitions and the library's deferred commands.
@MainActor func spinMainRunLoop(_ seconds: TimeInterval = 0.6) {
  RunLoop.main.run(until: Date().addingTimeInterval(seconds))
}
#endif
