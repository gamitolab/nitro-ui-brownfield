import NitroBrownfield
import UIKit
import XCTest

/// Surface activity across modal presentations, read through the public API of the shared runtime
/// (`BrownfieldRuntime.activity(ofSurface:)` and its listener).
///
/// These cases need a window scene: a presented view controller reaches a window only inside an app. So they run
/// in this test target, hosted by the example app, with a window of the app's scene.
@MainActor
final class SurfaceActivityPresentationTests: XCTestCase {
  private var window: UIWindow!
  private var recorder: ActivityListener!
  private var hosts: [SurfaceViewController] = []

  override func setUp() async throws {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    window = UIWindow(windowScene: scene)
    window.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
    recorder = ActivityListener()
    BrownfieldRuntime.shared.addListener(recorder)
  }

  override func tearDown() async throws {
    BrownfieldRuntime.shared.removeListener(recorder)
    window.rootViewController?.dismiss(animated: false)
    hosts.forEach { $0.close() }
    hosts.removeAll()
    window.isHidden = true
    window = nil
    spin(0.1)
  }

  private func spin(_ seconds: TimeInterval) {
    RunLoop.main.run(until: Date().addingTimeInterval(seconds))
  }

  private func spin(until condition: () -> Bool, timeout: TimeInterval = 5) {
    let deadline = Date().addingTimeInterval(timeout)
    while !condition(), Date() < deadline { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }
  }

  private func screen(_ descriptor: SurfaceDescriptor) -> SurfaceViewController {
    let host = SurfaceViewController(descriptor: descriptor)
    hosts.append(host)
    return host
  }

  /// A new descriptor of the example's `PlainScreen`, which takes no props.
  private func plain() throws -> SurfaceDescriptor {
    try SurfaceDescriptor(name: "PlainScreen")
  }

  private func activity(_ descriptor: SurfaceDescriptor) -> SurfaceActivity? {
    BrownfieldRuntime.shared.activity(ofSurface: descriptor.id)
  }

  /// Shows `root` and waits until `descriptor`'s screen is active.
  private func show(_ root: UIViewController, activating descriptor: SurfaceDescriptor) {
    window.rootViewController = root
    window.makeKeyAndVisible()
    spin(until: { activity(descriptor)?.isActive == true })
    XCTAssertEqual(activity(descriptor)?.isActive, true, "precondition: the root screen is active once shown")
  }

  /// Presents and waits until the presented controller's view is in the window.
  private func present(_ presented: UIViewController, over presenting: UIViewController) {
    presenting.present(presented, animated: false)
    spin(until: { presented.viewIfLoaded?.window != nil })
    spin(0.2)
    XCTAssertNotNil(presented.viewIfLoaded?.window, "precondition: it was presented")
  }

  /// A card presented over full screen leaves the screen below active, and the card is the latest active one.
  func testOverFullScreenLeavesTheScreenBelowActiveAndTheCardIsLatest() throws {
    let a = try plain()
    let below = screen(a)
    show(below, activating: a)
    let c = try plain()
    let card = screen(c)
    card.modalPresentationStyle = .overFullScreen
    present(card, over: below)
    let belowActivity = try XCTUnwrap(activity(a))
    let cardActivity = try XCTUnwrap(activity(c))
    XCTAssertTrue(belowActivity.isActive)
    XCTAssertTrue(cardActivity.isActive)
    XCTAssertGreaterThan(cardActivity.activatedAt, belowActivity.activatedAt)
  }

  /// A page sheet does not cover the screen below.
  func testPageSheetLeavesTheScreenBelowActive() throws {
    let a = try plain()
    let below = screen(a)
    show(below, activating: a)
    let sheet = UIViewController()
    sheet.modalPresentationStyle = .pageSheet
    present(sheet, over: below)
    XCTAssertEqual(activity(a)?.isActive, true)
  }

  /// A full-screen presentation is a real transition: the screen below gets `viewWillDisappear` and is inactive.
  func testFullScreenPresentationCoversTheScreenBelow() throws {
    let a = try plain()
    let below = screen(a)
    show(below, activating: a)
    let cover = UIViewController()
    cover.modalPresentationStyle = .fullScreen
    present(cover, over: below)
    XCTAssertEqual(activity(a)?.isActive, false)
  }

  /// A second host of an id another host holds fails as a duplicate and does not speak for the id: only the
  /// holder's own disappearance is reported.
  func testDuplicateHostDoesNotSpeakForTheId() throws {
    let a = try plain()
    let holder = screen(a)
    show(holder, activating: a)
    let holderActivity = try XCTUnwrap(activity(a))
    recorder.events.removeAll()
    let duplicate = screen(a)
    let navigation = UINavigationController(rootViewController: duplicate)
    // Full screen, so the holder gets viewWillDisappear (a page sheet, the iPhone default, would leave it active).
    navigation.modalPresentationStyle = .fullScreen
    present(navigation, over: holder)
    XCTAssertTrue(duplicate.isViewLoaded, "precondition: the duplicate loaded its view, so it tried to open")
    if case .failed(let failure) = duplicate.state {
      XCTAssertEqual(failure.cause, .duplicateSurfaceId(id: a.id))
    } else {
      XCTFail("the second host must fail as a duplicate, got \(duplicate.state)")
    }
    XCTAssertEqual(activity(a)?.activatedAt, holderActivity.activatedAt)
    XCTAssertEqual(activity(a)?.isActive, false)
    let reported = recorder.events.filter { $0.id == a.id }.map(\.activity)
    XCTAssertEqual(reported.count, 1, "one report for the id: \(reported)")
    XCTAssertEqual(reported.first??.isActive, false)
    XCTAssertEqual(reported.first??.activatedAt, holderActivity.activatedAt)
  }
}

/// Records the activity changes the shared runtime reports.
@MainActor
private final class ActivityListener: BrownfieldRuntimeListener {
  struct Event: Equatable {
    let id: String
    let activity: SurfaceActivity?
  }

  var events: [Event] = []

  func runtime(_ runtime: BrownfieldRuntime, surface id: String, didChange activity: SurfaceActivity?) {
    events.append(Event(id: id, activity: activity))
  }
}
