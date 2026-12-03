import XCTest

/// The example app's two screens. React content is found by its text, which UIKit exposes as the accessibility label
/// (the renderer has no accessibility identifier prop); native controls and the surface containers use accessibility
/// identifiers.
final class HostIOSUITests: XCTestCase {
  private var app: XCUIApplication!
  private let timeout: TimeInterval = 10

  override func setUp() {
    continueAfterFailure = false
    app = XCUIApplication()
    // No dev server, whatever a pairing file or the dev variant's recorded URL says (only the dev variant reads them).
    app.launchArguments += ["-NitroBrownfieldDevServer", "off"]
    app.launch()
  }

  /// A native list pushes a full-screen React surface on the app's own stack, and back works.
  func testFullScreenSurfaceOnNativeStack() {
    app.cells["home.fullScreen"].tap()
    XCTAssertTrue(app.staticTexts["Profile of Ada"].waitForExistence(timeout: timeout))
    XCTAssertEqual(app.navigationBars.element.identifier, "Profile")
    app.navigationBars.buttons.element(boundBy: 0).tap()
    XCTAssertTrue(app.cells["home.fullScreen"].waitForExistence(timeout: timeout))
  }

  /// Twenty open/close cycles in one process: every open mounts and shows the surface.
  func testTwentyOpenCloseCyclesAllMount() {
    for cycle in 1...20 {
      app.cells["home.fullScreen"].tap()
      XCTAssertTrue(app.staticTexts["Profile of Ada"].waitForExistence(timeout: timeout), "cycle \(cycle)")
      app.navigationBars.buttons.element(boundBy: 0).tap()
      XCTAssertTrue(app.cells["home.fullScreen"].waitForExistence(timeout: timeout), "cycle \(cycle)")
    }
  }

  /// A React block inside a native screen re-renders when native changes its props.
  func testEmbeddedBlockFollowsNativeProps() {
    app.cells["home.embedded"].tap()
    XCTAssertTrue(app.staticTexts["Native count: 0"].waitForExistence(timeout: timeout))
    let state = app.staticTexts["embedded.state"]
    XCTAssertTrue(state.waitForLabel(equalTo: "Block state: live", timeout: timeout), "last label: \"\(state.label)\"")
    let increment = app.steppers["embedded.stepper"].buttons["Increment"]
    for _ in 0..<3 { increment.tap() }
    XCTAssertTrue(app.staticTexts["Native count: 3"].waitForExistence(timeout: timeout))
    XCTAssertEqual(app.staticTexts["embedded.value"].label, "Native value: 3")
  }

  /// Taps on the native stepper right after the screen opens all register, and the block follows.
  func testRapidStepperTapsAllRegister() {
    app.cells["home.embedded"].tap()
    XCTAssertTrue(app.staticTexts["Native count: 0"].waitForExistence(timeout: timeout))
    let increment = app.steppers["embedded.stepper"].buttons["Increment"]
    for _ in 0..<15 { increment.tap() }
    XCTAssertTrue(app.staticTexts["Native count: 15"].waitForExistence(timeout: timeout))
    XCTAssertEqual(app.staticTexts["embedded.value"].label, "Native value: 15")
  }
}
