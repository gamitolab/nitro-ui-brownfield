// Unit tests of the notice shown when the dev server did not answer. Run with the command in
// ios/Tests/README.md. Behind NUIB_UNIT_TESTS for the reason given in DevelopmentServerSourceTests.swift.
#if NUIB_UNIT_TESTS && DEBUG
import Foundation
import XCTest

@testable import NitroBrownfieldCore

@MainActor
final class DevelopmentNoticeTests: XCTestCase {
  private let server = URL(string: "http://localhost:8090")!

  func testACauseThatEndsInAFullStopDoesNotDoubleIt() {
    XCTAssertEqual(
      DevelopmentOverlay.noticeText(server: server, cause: "Could not connect to the server."),
      "The dev server localhost:8090 did not answer: Could not connect to the server. Showing the app's embedded content.")
  }

  func testACauseWithoutAFullStopGetsOne() {
    XCTAssertEqual(
      DevelopmentOverlay.noticeText(server: server, cause: "no answer within 2000 ms"),
      "The dev server localhost:8090 did not answer: no answer within 2000 ms. Showing the app's embedded content.")
  }
}
#endif
