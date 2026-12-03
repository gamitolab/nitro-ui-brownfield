import XCTest

/// The viewer paired with a dev server, as `nuib dev` leaves it: the library's development indicator, Fast Refresh and a
/// full reload work inside it as in any app built with the dev variant. Skipped unless run with
/// `TEST_RUNNER_VIEWER_DEV_SERVER=<url>` (a running `nuib dev`) and `TEST_RUNNER_VIEWER_SOURCE_ROOT=<absolute path of
/// <project>/src>`. The tests edit that project's sources and restore their bytes when they end, pass or fail.
@MainActor
final class ViewerDevelopmentUITests: XCTestCase {
  private let app = XCUIApplication()

  override func setUp() async throws {
    continueAfterFailure = false
  }

  func testFastRefreshShowsTheEditAndKeepsTheAppliedPropsAndTheHost() throws {
    try openCounterWithCountFive()
    let ids = app.staticTexts["viewer.hosts.ids"].label
    try edit(try sourceFile("surfaces/Counter.tsx"), replacing: ">React block<", with: ">React block, edited<")
    XCTAssertTrue(app.staticTexts["React block, edited"].waitForExistence(timeout: 30), "Fast Refresh showed the edit")
    XCTAssertTrue(app.staticTexts["Native count: 5"].exists, "the applied props stay")
    XCTAssertEqual(app.staticTexts["viewer.hosts.ids"].label, ids, "same host")
    XCTAssertEqual(app.staticTexts["viewer.hosts"].label, "Hosts 1 · mounts 1", "no remount")
    // `TEST_RUNNER_VIEWER_HOLD=<seconds>` keeps the edited screen up for a screenshot by hand.
    if let hold = ProcessInfo.processInfo.environment["VIEWER_HOLD"].flatMap(UInt32.init) { sleep(hold) }
  }

  func testAFullReloadRunsTheEditedCodeWithTheAppliedProps() throws {
    try openCounterWithCountFive()
    try edit(
      try sourceFile("surfaces.tsx"), replacing: "registerSurface<CounterProps>('Counter', Counter)",
      with: "registerSurface<CounterProps>('Counter', (props: CounterProps) => Counter({ count: props.count + 1000 }))")
    XCTAssertTrue(app.staticTexts["Native count: 1005"].waitForExistence(timeout: 40), "the reload ran the new code with the applied props")
    XCTAssertTrue(app.buttons["nuib.dev.indicator"].exists)
  }

  // MARK: Helpers

  private func openCounterWithCountFive() throws {
    guard let server = ProcessInfo.processInfo.environment["VIEWER_DEV_SERVER"] else {
      throw XCTSkip("needs TEST_RUNNER_VIEWER_DEV_SERVER=<url> and a running nuib dev")
    }
    _ = try sourceFile("surfaces.tsx")
    app.launchArguments = ["-NitroBrownfieldDevServer", server]
    app.launch()
    XCTAssertTrue(app.buttons["nuib.dev.indicator"].waitForExistence(timeout: 30), "paired: the indicator shows")
    app.buttons["surface.Counter"].tap()
    XCTAssertTrue(app.staticTexts["Native count: 0"].waitForExistence(timeout: 20))
    let field = app.textFields["field.count"]
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    field.tap()
    field.typeText(XCUIKeyboardKey.delete.rawValue + "5\n")
    app.buttons["viewer.apply"].tap()
    XCTAssertTrue(app.staticTexts["Native count: 5"].waitForExistence(timeout: 10))
  }

  private func sourceFile(_ path: String) throws -> URL {
    guard let root = ProcessInfo.processInfo.environment["VIEWER_SOURCE_ROOT"] else {
      throw XCTSkip("needs TEST_RUNNER_VIEWER_SOURCE_ROOT=<absolute path of <project>/src>")
    }
    return URL(fileURLWithPath: root).appendingPathComponent(path)
  }

  private var edited: Set<URL> = []

  /// Replaces one occurrence in a source file and restores the original bytes when the test ends.
  private func edit(_ file: URL, replacing old: String, with new: String) throws {
    let current = try Data(contentsOf: file)
    if !edited.contains(file) {
      edited.insert(file)
      addTeardownBlock { try? current.write(to: file) }
    }
    let text = String(decoding: current, as: UTF8.self)
    XCTAssertTrue(text.contains(old), "\(file.lastPathComponent) no longer contains \(old)")
    try Data(text.replacingOccurrences(of: old, with: new).utf8).write(to: file)
  }
}
