import XCTest

/// The two variants of the artifact (release and dev). The app's source has nothing for development: what changes is
/// which artifact it links.
///
/// - Release (`xcodebuild -project …`, the default): a pairing is ignored; the packaged content runs and nothing is
///   shown. Runs by default.
/// - Dev (`nuib dev ios` in examples/surfaces does the linking; by hand: `nuib link --dev ../ios`, then
///   `xcodebuild -workspace ios/HostIOSBinary.xcodeproj/project.xcworkspace …`) with `TEST_RUNNER_NUIB_VARIANT=dev`:
///   not paired, paired with the server down, and, with `TEST_RUNNER_HOST_DEV_SERVER=<url>`, paired with the server up.
///   `TEST_RUNNER_NUIB_RECORDED_SERVER=<host:port>` when the project's `dev.port` is not 8081.
final class VariantUITests: XCTestCase {
  private var app: XCUIApplication!
  private let timeout: TimeInterval = 15
  private let environment = ProcessInfo.processInfo.environment
  private var isDev: Bool { environment["NUIB_VARIANT"] == "dev" }

  override func setUp() {
    continueAfterFailure = false
    app = XCUIApplication()
  }

  // MARK: Release

  /// The release artifact never reads a pairing: even paired with a running server, it shows the packaged content
  /// and no indicator or notice.
  func testReleaseArtifactIgnoresPairing() throws {
    if isDev { throw XCTSkip("checks the release artifact") }
    launchAndOpenBlock(server: environment["HOST_DEV_SERVER"] ?? "http://127.0.0.1:1")
    assertBlockLive()
    XCTAssertFalse(app.buttons["nuib.dev.indicator"].exists)
    XCTAssertFalse(app.staticTexts["nuib.dev.notice"].exists)
  }

  // MARK: Dev

  func testDevNotPairedStartsFromPackagedContent() throws {
    try requireDev()
    launchAndOpenBlock(server: "off")
    assertBlockLive()
    XCTAssertFalse(app.buttons["nuib.dev.indicator"].exists)
    XCTAssertFalse(app.staticTexts["nuib.dev.notice"].exists)
  }

  /// Not paired, the dev artifact tries the dev server URL `nuib package --variant dev` recorded in the framework's
  /// Info.plist (`http://localhost:<dev.port>`). An empty launch argument falls through; a pairing file left by the
  /// advanced flow would win over the recorded URL, so this test needs none for the app. With nothing listening the
  /// notice names the recorded server; with a server there, the indicator does, once it is connected.
  func testDevNotPairedTriesTheRecordedServer() throws {
    try requireDev()
    let server = environment["NUIB_RECORDED_SERVER"] ?? "localhost:8081"
    launchAndOpenBlock(server: "")
    let notice = app.staticTexts["nuib.dev.notice"]
    let indicator = app.buttons["nuib.dev.indicator"]
    let deadline = Date().addingTimeInterval(timeout)
    while !notice.exists && !indicator.exists && Date() < deadline { _ = notice.waitForExistence(timeout: 1) }
    if notice.exists {
      XCTAssertTrue(notice.label.contains("The dev server \(server) did not answer: "), notice.label)
    } else {
      XCTAssertTrue(indicator.exists, "neither the notice nor the indicator names the recorded server")
      let connected = "React dev · connected to \(server)"
      XCTAssertTrue(
        indicator.waitForLabel(containing: connected, timeout: 30),
        "the indicator never said \"\(connected)\"; last label: \"\(indicator.label)\"")
    }
  }

  func testDevPairedWithServerDownShowsNoticeWithCauseAndPackagedContent() throws {
    try requireDev()
    launchAndOpenBlock(server: "http://127.0.0.1:1")
    let notice = app.staticTexts["nuib.dev.notice"]
    XCTAssertTrue(notice.waitForExistence(timeout: timeout))
    XCTAssertTrue(notice.label.contains("The dev server 127.0.0.1:1 did not answer: "), notice.label)
    XCTAssertTrue(notice.label.contains("Could not connect to the server"), notice.label)
    assertBlockLive()
  }

  func testDevPairedWithServerUpLoadsScriptsAndShowsIndicator() throws {
    let server = try devServer()
    // The first download from the server can take longer than the block's usual timeout: wait for the indicator first.
    app.launchArguments = ["-NitroBrownfieldDevServer", server]
    app.launch()
    let indicator = app.buttons["nuib.dev.indicator"]
    XCTAssertTrue(indicator.waitForExistence(timeout: 30))
    // The indicator exists from the first attempt and says "connecting to …" until the server answers.
    let connected = "React dev · connected to \(Self.hostAndPort(server))"
    XCTAssertTrue(
      indicator.waitForLabel(containing: connected, timeout: 30),
      "the indicator never said \"\(connected)\"; last label: \"\(indicator.label)\"")
    app.cells["home.embedded"].tap()
    XCTAssertTrue(app.staticTexts["Native count: 0"].waitForExistence(timeout: timeout))
    assertBlockLive()
    // The indicator opens NitroUIDev's developer menu, without Nitro UI's app delegate.
    indicator.tap()
    let menuRow = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Copy server URL")).firstMatch
    XCTAssertTrue(menuRow.waitForExistence(timeout: timeout), "the developer menu opened")
  }

  // MARK: Helpers

  /// Launches with `-NitroBrownfieldDevServer <server>` (`off`: no server; empty: fall through to the recorded URL)
  /// and opens the embedded block's screen.
  private func launchAndOpenBlock(server: String) {
    app.launchArguments = ["-NitroBrownfieldDevServer", server]
    app.launch()
    app.cells["home.embedded"].tap()
    XCTAssertTrue(app.staticTexts["Native count: 0"].waitForExistence(timeout: timeout))
  }

  private func assertBlockLive(file: StaticString = #filePath, line: UInt = #line) {
    let state = app.staticTexts["embedded.state"]
    XCTAssertTrue(
      state.waitForLabel(equalTo: "Block state: live", timeout: timeout),
      "the block never became live; last label: \"\(state.label)\"", file: file, line: line)
  }

  private func requireDev() throws {
    if !isDev { throw XCTSkip("needs the dev artifact (nuib link --dev) and TEST_RUNNER_NUIB_VARIANT=dev") }
  }

  private func devServer() throws -> String {
    try requireDev()
    guard let server = environment["HOST_DEV_SERVER"] else { throw XCTSkip("needs TEST_RUNNER_HOST_DEV_SERVER=<url>") }
    return server
  }

  private static func hostAndPort(_ server: String) -> String {
    let withoutScheme = server.components(separatedBy: "://").last ?? server
    return withoutScheme.components(separatedBy: "/").first ?? withoutScheme
  }
}
