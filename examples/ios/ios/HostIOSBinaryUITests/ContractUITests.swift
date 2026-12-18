import XCTest

/// The contracts of examples/surfaces (`src/app.contract.ts`), compiled into the `HostUI` binary, in both directions:
/// React calls the app's `AppServices` provider, the app calls the `CounterReport` provider of the `Counter` block,
/// and a value the app sets reaches React. React content is found by its text; native controls by identifier.
final class ContractUITests: XCTestCase {
  private var app: XCUIApplication!
  private let timeout: TimeInterval = 10

  override func setUp() {
    continueAfterFailure = false
    app = XCUIApplication()
    app.launchArguments += ["-NitroBrownfieldDevServer", "off"]
    app.launch()
  }

  /// React calls the app: a sync call while it renders (the greeting), then a Promise call from a React button.
  func testReactCallsTheApp() {
    app.cells["home.fullScreen"].tap()
    XCTAssertTrue(app.staticTexts["Profile of Ada"].waitForExistence(timeout: timeout))
    XCTAssertTrue(app.staticTexts["Hello Ada, from the native app"].waitForExistence(timeout: timeout), app.debugDescription)
    XCTAssertTrue(app.staticTexts["Check-in: not checked in"].exists)
    app.staticTexts["Check in"].tap()
    XCTAssertTrue(app.staticTexts["Check-in: checked in 1 time"].waitForExistence(timeout: timeout), app.debugDescription)
    app.staticTexts["Check in"].tap()
    XCTAssertTrue(app.staticTexts["Check-in: checked in 2 times"].waitForExistence(timeout: timeout), app.debugDescription)
  }

  /// The app calls React: a sync call to the block's provider answers with what the block renders now.
  func testAppCallsTheBlock() {
    app.cells["home.embedded"].tap()
    let state = app.staticTexts["embedded.state"]
    XCTAssertTrue(state.waitForLabel(equalTo: "Block state: live", timeout: timeout), "last label: \"\(state.label)\"")
    let increment = app.steppers["embedded.stepper"].buttons["Increment"]
    for _ in 0..<3 { increment.tap() }
    XCTAssertTrue(app.staticTexts["Native count: 3"].waitForExistence(timeout: timeout))
    app.buttons["embedded.ask"].tap()
    let answer = app.staticTexts["embedded.answer"]
    XCTAssertTrue(answer.waitForLabel(equalTo: "Block says: React count: 3", timeout: timeout), "last label: \"\(answer.label)\"")
  }

  /// A value the app sets reaches the block, which re-renders with it.
  func testAppValueReachesTheBlock() {
    app.cells["home.embedded"].tap()
    XCTAssertTrue(app.staticTexts["Messages: 0"].waitForExistence(timeout: timeout), app.debugDescription)
    app.buttons["embedded.addMessage"].tap()
    XCTAssertTrue(app.staticTexts["Messages: 1"].waitForExistence(timeout: timeout), app.debugDescription)
    app.buttons["embedded.addMessage"].tap()
    app.buttons["embedded.addMessage"].tap()
    XCTAssertTrue(app.staticTexts["Messages: 3"].waitForExistence(timeout: timeout), app.debugDescription)
  }
}
