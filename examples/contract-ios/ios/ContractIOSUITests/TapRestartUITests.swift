import XCTest

/// Delivers the real tap the scenario `restart-on-tap` waits for. The app runs the scenario named by the
/// environment variable `CONTRACT_SCENARIO` (`restart-on-tap` by default, or `all`) from its launch argument; when
/// the scenario's own screen ("Orders screen T") appears, the test taps its "Restart from a tap" button, then reads
/// the result line from the home screen's log.
final class TapRestartUITests: XCTestCase {
  func testRestartFromATap() {
    continueAfterFailure = false
    let scenario = ProcessInfo.processInfo.environment["CONTRACT_SCENARIO"] ?? "restart-on-tap"
    let app = XCUIApplication()
    app.launchArguments += ["-ContractScenario", scenario]
    app.launch()

    // `all` reaches this scenario after every other one, in a few minutes.
    XCTAssertTrue(app.staticTexts["Orders screen T"].waitForExistence(timeout: scenario == "all" ? 900 : 60), app.debugDescription)
    let button = app.staticTexts["Restart from a tap"]
    XCTAssertTrue(button.waitForExistence(timeout: 10), app.debugDescription)
    button.tap()

    let done = scenario == "all" ? "all DONE" : "restart-on-tap "
    let log = app.textViews["log"]
    let finished = NSPredicate { _, _ in
      guard log.exists, let text = log.value as? String else { return false }
      return text.contains(done) && (text.contains("restart-on-tap PASS") || text.contains("restart-on-tap FAIL"))
    }
    let waited = XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: finished, object: nil)], timeout: 120)
    XCTAssertEqual(waited, .completed, "no result line in the log")
    let text = log.value as? String ?? ""
    let result = text.split(separator: "\n").filter { $0.hasPrefix("restart-on-tap PASS") || $0.hasPrefix("restart-on-tap FAIL") }
    XCTAssertEqual(result.count, 1, text)
    XCTAssertTrue(result.first?.hasPrefix("restart-on-tap PASS") == true, String(result.first ?? "none"))
  }
}
