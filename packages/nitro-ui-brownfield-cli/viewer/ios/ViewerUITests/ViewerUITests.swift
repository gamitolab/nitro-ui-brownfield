import XCTest

/// The viewer against a real project that registers the surfaces named below, rendered with `scripts/render.ts` (its surfaces and presets are
/// named below). The app starts unpaired (`-NitroBrownfieldDevServer off`), so surfaces run from the artifact's
/// embedded content. The app sources themselves name no project.
final class ViewerUITests: XCTestCase {
  override func setUp() {
    continueAfterFailure = false
  }

  // MARK: a. the list

  func testListsEverySurfaceOfTheCatalogue() {
    let app = launch()
    for name in ["Cart", "Counter", "Crasher", "Profile", "Wizard"] {
      XCTAssertTrue(app.buttons["surface.\(name)"].waitForExistence(timeout: 10), "\(name) is listed")
    }
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS '5 surfaces'")).firstMatch.exists)
  }

  // MARK: b. the form, apply

  func testApplyUpdatesThePropsOfTheOpenSurfaceWithoutRemount() {
    let app = launch()
    open("Counter", in: app)
    XCTAssertTrue(app.staticTexts["Native count: 0"].waitForExistence(timeout: 15))
    let ids = app.staticTexts["viewer.hosts.ids"].label
    replaceText(in: app, app.textFields["field.count"], with: "7")
    tap(app.buttons["viewer.apply"], in: app)
    XCTAssertTrue(app.staticTexts["Native count: 7"].waitForExistence(timeout: 10))
    XCTAssertEqual(app.staticTexts["viewer.hosts.ids"].label, ids, "same descriptor id: updated, not reopened")
    XCTAssertEqual(app.staticTexts["viewer.hosts"].label, "Hosts 1 · mounts 1", "one mount report: no remount")
    XCTAssertEqual(json(app).label, #"{"count":7}"#)
  }

  func testANumberThatDoesNotParseIsReportedAndNothingIsApplied() {
    let app = launch()
    open("Counter", in: app)
    XCTAssertTrue(app.staticTexts["Native count: 0"].waitForExistence(timeout: 15))
    replaceText(in: app, app.textFields["field.count"], with: "seven")
    tap(app.buttons["viewer.apply"], in: app)
    XCTAssertTrue(app.staticTexts[#"count: "seven" is not a number"#].waitForExistence(timeout: 5))
    XCTAssertEqual(json(app).label, #"{"count":0}"#)
  }

  /// Every admitted type, on a schema given as data: the project has only strings, numbers and booleans, so this test
  /// gives Profile a schema with every kind (the surface ignores the props it does not use).
  func testTheFormHasAControlForEveryAdmittedType() {
    let app = launch(data: Self.everyKindData)
    open("Profile", in: app)
    XCTAssertTrue(app.staticTexts["Profile of Ada"].waitForExistence(timeout: 15))
    // string
    replaceText(in: app, app.textFields["field.userName"], with: "Grace")
    // number
    replaceText(in: app, app.textFields["field.limit"], with: "2.5")
    // boolean
    flip(in: app, app.switches["field.compact"])
    // optional literal union: switch it on, pick a member
    flip(in: app, app.switches["present.filter"])
    reveal(app.segmentedControls["field.filter"], in: app)
    app.segmentedControls["field.filter"].buttons["all"].tap()
    // optional nested object with an optional member
    flip(in: app, app.switches["present.address"])
    replaceText(in: app, app.textFields["field.address.street"], with: "Main")
    flip(in: app, app.switches["present.address.zip"])
    replaceText(in: app, app.textFields["field.address.zip"], with: "08001")
    // array: two items, remove the first
    tap(app.buttons["add.tags"], in: app)
    tap(app.buttons["add.tags"], in: app)
    replaceText(in: app, app.textFields["field.tags[0]"], with: "a")
    replaceText(in: app, app.textFields["field.tags[1]"], with: "b")
    tap(app.buttons["remove.tags[0]"], in: app)
    tap(app.buttons["viewer.apply"], in: app)
    XCTAssertEqual(
      json(app).label,
      #"{"address":{"street":"Main","zip":"08001"},"compact":true,"filter":"all","limit":2.5,"tags":["b"],"userName":"Grace"}"#)
    XCTAssertTrue(app.staticTexts["Profile of Grace"].waitForExistence(timeout: 10))
    // switching an optional field off leaves the prop out
    flip(in: app, app.switches["present.address"])
    tap(app.buttons["viewer.apply"], in: app)
    XCTAssertFalse(json(app).label.contains("address"))
  }

  // MARK: c. the three frames

  func testTheSameSurfaceAsScreenBlockAndListCell() {
    let app = launch()
    open("Counter", in: app)
    // block: adjustable width and height, the size shown
    XCTAssertTrue(app.staticTexts["Native count: 0"].waitForExistence(timeout: 15))
    XCTAssertTrue(app.staticTexts["viewer.block.size"].label.hasPrefix("Host size 320 × 180 pt"))
    app.buttons["viewer.block.width.minus"].tap()
    app.buttons["viewer.block.height.plus"].tap()
    XCTAssertTrue(app.staticTexts["viewer.block.size"].label.hasPrefix("Host size 300 × 200 pt"))
    // list cell: one host per row
    tap(app.segmentedControls["viewer.frame"].buttons["List cell"], in: app)
    let hosts = reveal(app.staticTexts["viewer.hosts"], in: app)
    XCTAssertTrue(hosts.waitForLabel("Hosts 4 · mounts 1,1,1,1", timeout: 20), hosts.label)
    // apply reaches every cell
    replaceText(in: app, app.textFields["field.count"], with: "3")
    tap(app.buttons["viewer.apply"], in: app)
    XCTAssertTrue(json(app).waitForLabel(#"{"count":3}"#, timeout: 5))
    XCTAssertEqual(app.staticTexts["viewer.hosts"].label, "Hosts 4 · mounts 1,1,1,1")
    // screen: a full-screen controller
    tap(app.segmentedControls["viewer.frame"].buttons["Screen"], in: app)
    tap(app.buttons["viewer.screen.open"], in: app)
    XCTAssertTrue(app.staticTexts["Native count: 3"].waitForExistence(timeout: 15))
    app.buttons["viewer.screen.close"].tap()
    XCTAssertTrue(app.buttons["viewer.screen.open"].waitForExistence(timeout: 5))
  }

  // MARK: d. presets

  func testAPresetFromTheRepositoryOpensWithItsProps() {
    let app = launch()
    open("Profile", in: app)
    let preset = app.buttons["preset.Ada"]
    tap(preset, in: app)
    XCTAssertTrue(app.staticTexts["Profile of Ada"].waitForExistence(timeout: 15))
    XCTAssertEqual(json(app).label, #"{"userName":"Ada"}"#)
    XCTAssertEqual(app.textFields["field.userName"].value as? String, "Ada")
  }

  func testInvalidPresetsAreListedWithFileAndReason() {
    let app = launch(data: Self.everyKindData)
    XCTAssertTrue(app.staticTexts["src/Profile.presets.json: presets[1].props.limit: expected a number, got a string"].waitForExistence(timeout: 10))
  }

  // MARK: e. timings

  func testTheTimingsPanelShowsTheBootStagesAndEachMount() {
    let app = launch()
    open("Counter", in: app)
    XCTAssertTrue(app.staticTexts["Native count: 0"].waitForExistence(timeout: 15))
    app.navigationBars.buttons.element(boundBy: 0).tap()
    app.buttons["viewer.timings"].tap()
    for stage in ["createHermes", "prepareBytecode", "evaluate"] {
      let row = app.descendants(matching: .any)["timing.boot.\(stage)"]
      XCTAssertTrue(row.waitForExistence(timeout: 10), "boot stage \(stage)")
      XCTAssertTrue(row.label.contains("ran ") || row.label.contains("merged") || row.label.contains("alreadyDone"), row.label)
    }
    let mount = app.descendants(matching: .any)["timing.mount.Counter.block"]
    XCTAssertTrue(mount.waitForExistence(timeout: 5))
    XCTAssertTrue(mount.label.contains("mount ran "), mount.label)
  }

  // MARK: Helpers

  private func launch(data: String? = nil) -> XCUIApplication {
    let app = XCUIApplication()
    app.launchArguments += ["-NitroBrownfieldDevServer", "off"]
    if let data { app.launchEnvironment["NUIB_VIEWER_DATA"] = data }
    app.launch()
    return app
  }

  private func open(_ surface: String, in app: XCUIApplication) {
    let row = app.buttons["surface.\(surface)"]
    XCTAssertTrue(row.waitForExistence(timeout: 10))
    row.tap()
  }

  /// Scrolls the form until the element is on screen: SwiftUI builds the rows of a long form lazily.
  @discardableResult
  private func reveal(_ element: XCUIElement, in app: XCUIApplication) -> XCUIElement {
    let list = app.scrollViews["viewer.scroll"].exists ? app.scrollViews["viewer.scroll"] : app.collectionViews.firstMatch
    for attempt in 0..<16 {
      if element.exists && element.isHittable { return element }
      if attempt < 8 { list.swipeUp(velocity: .slow) } else { list.swipeDown(velocity: .slow) }
    }
    XCTAssertTrue(element.exists && element.isHittable, "\(element) is on screen")
    return element
  }

  private func tap(_ element: XCUIElement, in app: XCUIApplication) {
    reveal(element, in: app).tap()
  }

  private func json(_ app: XCUIApplication) -> XCUIElement {
    reveal(app.staticTexts["viewer.props.json"], in: app)
  }

  private func replaceText(in app: XCUIApplication, _ field: XCUIElement, with text: String) {
    reveal(field, in: app).tap()
    let current = field.value as? String ?? ""
    let placeholder = field.placeholderValue ?? ""
    let count = current == placeholder ? 0 : current.count
    field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: count) + text + "\n")
  }

  /// Flips a SwiftUI switch and waits for its value to change (the tap must land on the switch, at the trailing end).
  private func flip(in app: XCUIApplication, _ toggle: XCUIElement) {
    reveal(toggle, in: app)
    let before = String(describing: toggle.value)
    for offset in [0.93, 0.88, 0.97] {
      toggle.coordinate(withNormalizedOffset: CGVector(dx: offset, dy: 0.5)).tap()
      let changed = XCTNSPredicateExpectation(predicate: NSPredicate(block: { _, _ in String(describing: toggle.value) != before }), object: toggle)
      if XCTWaiter.wait(for: [changed], timeout: 2) == .completed { return }
    }
    XCTFail("\(toggle) did not change from \(before)")
  }

  /// Profile with a schema of every admitted kind, one invalid preset problem.
  static let everyKindData = #"""
  {"schema":"nuib.viewer/1","artifact":{"name":"Example","version":"0.0.0"},"contractHash":"",
   "surfaces":[{"name":"Profile","initialProps":{"userName":"Ada","limit":0,"compact":false,"tags":[]},"presets":[],
     "fields":[
      {"key":"userName","label":"userName","optional":false,"control":{"kind":"text"}},
      {"key":"filter","label":"filter","optional":true,"control":{"kind":"picker","type":"Filter","options":["lastMonth","all"]}},
      {"key":"limit","label":"limit","optional":false,"control":{"kind":"number"}},
      {"key":"compact","label":"compact","optional":false,"control":{"kind":"toggle"}},
      {"key":"address","label":"address","optional":true,"control":{"kind":"section","type":"Address","fields":[
        {"key":"street","label":"street","optional":false,"control":{"kind":"text"}},
        {"key":"zip","label":"zip","optional":true,"control":{"kind":"text"}}]}},
      {"key":"tags","label":"tags","optional":false,"control":{"kind":"list","element":{"kind":"text"}}}]}],
   "problems":[{"file":"src/Profile.presets.json","path":"presets[1].props.limit","reason":"expected a number, got a string"}]}
  """#
}

extension XCUIElement {
  /// Waits until the element's label equals `label`.
  func waitForLabel(_ label: String, timeout: TimeInterval) -> Bool {
    let expectation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", label), object: self)
    return XCTWaiter.wait(for: [expectation], timeout: timeout) == .completed
  }
}
