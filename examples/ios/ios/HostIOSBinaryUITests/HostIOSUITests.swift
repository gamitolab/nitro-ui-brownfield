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

  /// Taps the surface's "Open link" control and waits for the status it shows to change.
  private func openLinkFromSurface() {
    XCTAssertTrue(app.staticTexts["Link: not opened"].waitForExistence(timeout: timeout))
    app.staticTexts["Open link"].tap()
    let changed = NSPredicate(format: "label BEGINSWITH 'Link: ' AND label != 'Link: not opened'")
    let status = app.staticTexts.matching(changed).firstMatch
    XCTAssertTrue(status.waitForExistence(timeout: timeout), "the link status did not change after the tap")
    XCTAssertEqual(status.label, "Link: opened")
  }

  /// A surface opens a URL with `Linking.openURL` (nitro-links), from the embedded block and from the full-screen
  /// surface. This app handles the scheme itself, so the call resolves without leaving the app.
  func testSurfaceOpensLink() {
    app.cells["home.embedded"].tap()
    openLinkFromSurface()
    app.navigationBars.buttons.element(boundBy: 0).tap()
    app.cells["home.fullScreen"].tap()
    XCTAssertTrue(app.staticTexts["Profile of Ada"].waitForExistence(timeout: timeout))
    openLinkFromSurface()
  }

  /// Opens the screen with the `Note` block and waits until the block is live.
  private func openNoteBlock() -> XCUIElement {
    app.cells["home.note"].tap()
    let state = app.staticTexts["note.state"]
    XCTAssertTrue(state.waitForLabel(equalTo: "Block state: live", timeout: timeout), "last label: \"\(state.label)\"")
    let block = app.otherElements["note.block"]
    XCTAssertTrue(block.exists)
    return block
  }

  /// The keyboard opens over a native screen and covers the lower part of an embedded block: the block reads the
  /// inset, and neither the block nor the native view the host placed under it moves.
  func testKeyboardLeavesTheHostLayoutAlone() {
    let block = openNoteBlock()
    let slot = app.staticTexts["note.slot"]
    XCTAssertTrue(app.staticTexts["Keyboard inset: 0"].waitForExistence(timeout: timeout))
    // The block reports the part of itself that the keyboard covers, so it has to reach that part of the screen.
    let small = block.frame.height
    app.buttons["note.resize"].tap()
    let grown = NSPredicate { _, _ in block.frame.height > small }
    XCTAssertEqual(XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: grown, object: nil)], timeout: timeout), .completed)
    let blockFrame = block.frame
    let slotFrame = slot.frame

    app.textFields.firstMatch.tap()
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: timeout), "the software keyboard did not open")
    let reported = NSPredicate(format: "label BEGINSWITH 'Keyboard inset: ' AND label != 'Keyboard inset: 0'")
    let inset = app.staticTexts.matching(reported).firstMatch
    XCTAssertTrue(inset.waitForExistence(timeout: timeout), "the block did not report a keyboard inset")
    XCTAssertGreaterThan(Int(inset.label.replacingOccurrences(of: "Keyboard inset: ", with: "")) ?? 0, 0)
    XCTAssertEqual(block.frame, blockFrame)
    XCTAssertEqual(slot.frame, slotFrame)
  }

  /// The host pins the block and the native views under it to the bottom of the screen: the block keeps the height
  /// the host gave it and the native views keep their place under it, on screen.
  func testBlockAtTheBottomLeavesTheHostViewsInPlace() {
    let block = openNoteBlock()
    let slot = app.staticTexts["note.slot"]
    XCTAssertTrue(app.staticTexts["Keyboard inset: 0"].waitForExistence(timeout: timeout))
    let height = block.frame.height
    let gap = slot.frame.minY - block.frame.maxY

    app.buttons["note.move"].tap()
    let moved = NSPredicate { _, _ in block.frame.minY > 300 }
    _ = XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: moved, object: nil)], timeout: timeout)
    XCTAssertTrue(slot.exists && app.staticTexts["note.state"].exists && app.buttons["note.move"].isHittable, app.debugDescription)
    XCTAssertEqual(block.frame.height, height, accuracy: 1, app.debugDescription)
    XCTAssertEqual(slot.frame.minY - block.frame.maxY, gap, accuracy: 1, app.debugDescription)
    XCTAssertLessThan(app.buttons["note.move"].frame.maxY, app.windows.firstMatch.frame.maxY)
  }

  /// The app's window switches between light and dark while a surface is open: the surface follows, as the native
  /// views around it do.
  func testOpenSurfaceFollowsTheWindowAppearance() {
    _ = openNoteBlock()
    let native = app.staticTexts["note.style"]
    XCTAssertEqual(native.label, "Native style: light")
    XCTAssertTrue(app.staticTexts["Color scheme: light"].waitForExistence(timeout: timeout))

    app.buttons["note.switchStyle"].tap()
    XCTAssertTrue(native.waitForLabel(equalTo: "Native style: dark", timeout: timeout))
    XCTAssertTrue(app.staticTexts["Color scheme: dark"].waitForExistence(timeout: timeout), "the open surface stayed light")
    app.buttons["note.switchStyle"].tap()
    XCTAssertTrue(native.waitForLabel(equalTo: "Native style: light", timeout: timeout))
    XCTAssertTrue(app.staticTexts["Color scheme: light"].waitForExistence(timeout: timeout), "the open surface stayed dark")
  }

  /// The host changes the block's height, takes the block out of the screen and puts it back: each time the block
  /// stays live and React lays its content out again in the new frame.
  func testBlockFollowsItsFrameAndComesBackAfterReattach() {
    let block = openNoteBlock()
    let bottom = app.staticTexts["Block bottom"]
    XCTAssertTrue(bottom.waitForExistence(timeout: timeout))
    let state = app.staticTexts["note.state"]
    // The text is pinned to the bottom of the block by React's layout, so it follows the block's bottom edge.
    let gap = block.frame.maxY - bottom.frame.maxY
    let small = block.frame.height
    func assertLaidOut(height: CGFloat, _ step: String) {
      let resized = NSPredicate { _, _ in abs(block.frame.height - height) < 1 && abs(block.frame.maxY - bottom.frame.maxY - gap) < 1 }
      let done = XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: resized, object: nil)], timeout: timeout) == .completed
      XCTAssertTrue(done, "\(step): block \(block.frame), bottom text \(bottom.frame), expected height \(height) and gap \(gap)")
      XCTAssertEqual(state.label, "Block state: live", step)
    }

    app.buttons["note.resize"].tap()
    assertLaidOut(height: small + 260, "after growing")
    app.buttons["note.reattach"].tap()
    assertLaidOut(height: small + 260, "after taking out and putting back")
    app.buttons["note.resize"].tap()
    assertLaidOut(height: small, "after shrinking")
  }
}
