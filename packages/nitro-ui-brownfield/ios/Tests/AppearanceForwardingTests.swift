// Unit tests of the appearance change the hosts forward to Nitro UI (issue #10). Run with the command in
// ios/Tests/README.md. Behind NUIB_UNIT_TESTS for the reason given in DevelopmentServerSourceTests.swift.
#if NUIB_UNIT_TESTS && DEBUG
import Foundation
import UIKit
import XCTest

@testable import NitroBrownfield

@MainActor final class AppearanceForwardingTests: XCTestCase {
  private let center = NotificationCenter()
  private var posted: [UIWindow] = []
  private var token: (any NSObjectProtocol)?

  override func setUp() async throws {
    token = center.addObserver(forName: AppearanceForwarding.notification, object: nil, queue: nil) { [weak self] notification in
      MainActor.assumeIsolated { self?.posted.append(notification.object as! UIWindow) }
    }
  }

  override func tearDown() async throws {
    if let token { center.removeObserver(token) }
  }

  func testTheNameIsTheOneNitroUIObserves() {
    XCTAssertEqual(AppearanceForwarding.notification.rawValue, "NitroUIColorSchemeDidChange")
  }

  func testSeveralHostsInOneWindowTellNitroUIOncePerChange() {
    let window = UIWindow()
    AppearanceForwarding.post(.dark, for: window, center: center)
    AppearanceForwarding.post(.dark, for: window, center: center)
    XCTAssertEqual(posted.count, 1)
    XCTAssertTrue(posted.first === window)

    AppearanceForwarding.post(.light, for: window, center: center)
    XCTAssertEqual(posted.count, 2)
  }

  func testEachWindowIsToldApart() {
    let first = UIWindow()
    let second = UIWindow()
    AppearanceForwarding.post(.dark, for: first, center: center)
    AppearanceForwarding.post(.dark, for: second, center: center)
    XCTAssertEqual(posted.count, 2)
    XCTAssertTrue(posted[1] === second)
  }

  func testAHostOutsideAWindowReportsNothing() {
    AppearanceForwarding.styleChanged(in: nil, center: center)
    XCTAssertTrue(posted.isEmpty)
  }
}
#endif
