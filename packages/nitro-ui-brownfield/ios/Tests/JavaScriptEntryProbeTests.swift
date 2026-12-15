// The real engine's answer to "is JavaScript on the stack?" (`EngineImpl.isInsideJavaScriptEntry`, which asks
// `ios/JavaScriptEntryProbe.swift`) when it is not: with a real runtime and nothing running, the answer must be "no",
// or every `restart()` and replacing `configure` would wait a run-loop turn. The "inside" answer needs JavaScript
// that calls native code, which this bundle has none of; RestartInsideJavaScriptTests covers what the facade does
// with it. Run with the command in ios/Tests/README.md. Behind NUIB_UNIT_TESTS for the reason given in
// DevelopmentServerSourceTests.swift.
#if NUIB_UNIT_TESTS && DEBUG
import Foundation
import XCTest

@testable import NitroBrownfieldCore

@MainActor final class JavaScriptEntryProbeTests: XCTestCase {
  func testTheRealEngineAnswersOutsideWhenNoJavaScriptIsOnTheStack() throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("nuib-entry-probe-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    let file = directory.appendingPathComponent("app.js")
    try Data("globalThis.__entryProbeTest = 1;".utf8).write(to: file)

    let engine = EngineImpl.shared
    engine.createRuntime(resolvingFilesIn: nil)
    defer { engine.destroyRuntime() }
    XCTAssertFalse(engine.isInsideJavaScriptEntry, "before the first evaluation nothing can be on the stack")

    try engine.runJavaScript(fromFileURL: file, sourceURL: file)
    XCTAssertFalse(engine.isInsideJavaScriptEntry, "the probe ran on a real runtime, outside JavaScript")
    XCTAssertFalse(engine.isInsideJavaScriptEntry, "asking again gives the same answer")
  }

  func testWithoutARuntimeTheAnswerIsOutside() {
    let engine = EngineImpl.shared
    engine.destroyRuntime()
    XCTAssertFalse(engine.isInsideJavaScriptEntry)
  }
}
#endif
