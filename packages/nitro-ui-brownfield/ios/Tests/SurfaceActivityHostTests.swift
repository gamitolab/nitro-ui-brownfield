// Surface activity from the real hosts (`SurfaceViewController`, `SurfaceHostView`) through `SurfaceCore` to
// `BrownfieldRuntime.activity(ofSurface:)`, its listeners, and the engine (JavaScript).
// Simulator, with a key window.
// The test target is a SwiftPM test bundle with no host app: root changes, pushes and pops reach the appearance
// callbacks there; a modal presentation never reaches the window, so no case here presents.
// Run with the command in ios/Tests/README.md.
#if NUIB_UNIT_TESTS && DEBUG
import UIKit
import XCTest

@testable import NitroBrownfield

@MainActor
final class SurfaceActivityHostTests: XCTestCase {
  private var engine: FakeEngine!
  private var runtime: BrownfieldRuntime!
  private var window: UIWindow!
  private var recorder: ActivityRecorder!

  override func setUp() async throws {
    engine = FakeEngine()
    runtime = BrownfieldRuntime(engine: engine, notificationCenter: NotificationCenter())
    recorder = ActivityRecorder()
    runtime.addListener(recorder)
    window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
  }

  override func tearDown() async throws {
    window.isHidden = true
    window = nil
    spinMainRunLoop(0.1)
  }

  private func surface(_ id: String) throws -> SurfaceViewController {
    SurfaceViewController(descriptor: try SurfaceDescriptor(id: id, name: "Points", props: [:]), runtime: runtime)
  }

  private func show(_ root: UIViewController) {
    window.rootViewController = root
    window.makeKeyAndVisible()
    spinMainRunLoop()
  }

  // MARK: Definition

  func test_viewController_isActiveBetweenDidAppearAndWillDisappear() throws {
    let a = try surface(TestIds.a)
    XCTAssertNil(runtime.activity(ofSurface: TestIds.a), "not registered before it opens")
    a.loadViewIfNeeded()  // viewDidLoad opens and registers it
    XCTAssertEqual(runtime.activity(ofSurface: TestIds.a), SurfaceActivity(isActive: false, activatedAt: 0))
    let navigation = UINavigationController(rootViewController: a)
    show(navigation)
    XCTAssertEqual(runtime.activity(ofSurface: TestIds.a)?.isActive, true)
    navigation.pushViewController(UIViewController(), animated: false)
    spinMainRunLoop()
    XCTAssertEqual(runtime.activity(ofSurface: TestIds.a)?.isActive, false)
  }

  func test_activatedAt_increasesWithEachActivation() throws {
    let a = try surface(TestIds.a)
    let b = try surface(TestIds.b)
    let navigation = UINavigationController(rootViewController: a)
    show(navigation)
    let first = try XCTUnwrap(runtime.activity(ofSurface: TestIds.a)).activatedAt
    navigation.pushViewController(b, animated: false)
    spinMainRunLoop()
    let pushed = try XCTUnwrap(runtime.activity(ofSurface: TestIds.b))
    XCTAssertTrue(pushed.isActive)
    XCTAssertGreaterThan(pushed.activatedAt, first)
    navigation.popViewController(animated: false)
    spinMainRunLoop()
    let back = try XCTUnwrap(runtime.activity(ofSurface: TestIds.a))
    XCTAssertTrue(back.isActive)
    XCTAssertGreaterThan(back.activatedAt, pushed.activatedAt, "a surface shown again is renumbered")
  }

  /// Being covered is not a transition of the surface state machine.
  func test_activity_doesNotChangeTheSurfaceState() throws {
    let a = try surface(TestIds.a)
    let navigation = UINavigationController(rootViewController: a)
    show(navigation)
    let before = a.state
    navigation.pushViewController(UIViewController(), animated: false)
    spinMainRunLoop()
    XCTAssertEqual(a.state, before)
    navigation.popViewController(animated: false)
    spinMainRunLoop()
    XCTAssertEqual(a.state, before)
  }

  // MARK: Registry edges

  func test_activity_isNilAfterClose_andListenersHearNil() throws {
    let a = try surface(TestIds.a)
    show(a)
    recorder.events.removeAll()
    a.close()
    spinMainRunLoop(0.1)
    XCTAssertNil(runtime.activity(ofSurface: TestIds.a))
    XCTAssertEqual(recorder.events.last, .activity(TestIds.a, nil))
  }

  func test_aHostOpenedFromACallback_isReportedOnceItRegisters() throws {
    // Opened from inside a library callback, a host opens (and registers) on the next main turn (`Commands`), so its
    // first appearance may come before its registration. Its activity must still reach the query and the listeners.
    let a = try surface(TestIds.a)
    var registeredInside = true
    Commands.transition {
      a.loadViewIfNeeded()  // viewDidLoad asks to open: deferred
      registeredInside = runtime.activity(ofSurface: TestIds.a) != nil
    }
    window.rootViewController = a
    window.makeKeyAndVisible()
    spinMainRunLoop()
    XCTAssertFalse(registeredInside, "the open was deferred, as the base's rule says")
    let activity = try XCTUnwrap(runtime.activity(ofSurface: TestIds.a))
    XCTAssertTrue(activity.isActive)
    XCTAssertEqual(recorder.events.last { if case .activity(TestIds.a, _) = $0 { return true } else { return false } }, .activity(TestIds.a, activity))
  }

  // MARK: Notification and JavaScript

  func test_everyListenerHearsEachChange_inOrder_insideATransition() throws {
    let second = ActivityRecorder()
    runtime.addListener(second)
    let a = try surface(TestIds.a)
    let navigation = UINavigationController(rootViewController: a)
    show(navigation)
    navigation.pushViewController(UIViewController(), animated: false)
    spinMainRunLoop()
    // Registration (inactive, order 0), didAppear, then the push.
    let changes: [Bool] = recorder.events.compactMap { event in
      guard case .activity(TestIds.a, let value?) = event else { return nil }
      return value.isActive
    }
    XCTAssertEqual(changes, [false, true, false])
    let activityEvents = { (events: [ActivityRecorder.Event]) -> [ActivityRecorder.Event] in
      events.filter { event in
        if case .activity = event { return true }
        return false
      }
    }
    XCTAssertEqual(activityEvents(second.events), activityEvents(recorder.events))
    XCTAssertTrue(recorder.insideTransition.allSatisfy { $0 }, "a command issued from the callback must be deferred")
  }

  func test_mountedSurface_sendsItsActivityToJavaScript_atMountAndOnEachChange() throws {
    runtime.configure(bundle: try makeFakeBundle(), bootPolicy: .eager)
    let a = try surface(TestIds.a)
    let navigation = UINavigationController(rootViewController: a)
    show(navigation)
    XCTAssertEqual(a.state, .live)
    navigation.pushViewController(UIViewController(), animated: false)
    spinMainRunLoop()
    let sent = engine.calls.filter { if case .sendActivity(TestIds.a, _) = $0 { return true } else { return false } }
    // At mount the view may not have appeared yet (viewDidLoad opens, the first layout mounts): the value at mount is
    // sent, then every change.
    XCTAssertEqual(sent.last, .sendActivity(TestIds.a, false))
    XCTAssertTrue(sent.contains(.sendActivity(TestIds.a, true)))
    let mountIndex = try XCTUnwrap(engine.calls.firstIndex(of: .mount(TestIds.a)))
    let firstSend = try XCTUnwrap(engine.calls.firstIndex { if case .sendActivity(TestIds.a, _) = $0 { return true } else { return false } })
    XCTAssertGreaterThan(firstSend, mountIndex, "nothing is sent before the surface's root exists")
  }

  func test_activatedAt_survivesARuntimeRestart() throws {
    runtime.configure(bundle: try makeFakeBundle(), bootPolicy: .eager)
    let a = try surface(TestIds.a)
    show(a)
    let before = try XCTUnwrap(runtime.activity(ofSurface: TestIds.a))
    runtime.restart()
    spinMainRunLoop()
    XCTAssertEqual(runtime.activity(ofSurface: TestIds.a), before)
    XCTAssertEqual(a.state, .live)
  }

  // MARK: Embedded block

  func test_hostView_followsTheAppearanceOfItsNearestController() throws {
    let screen = UIViewController()
    let block = SurfaceHostView(descriptor: try SurfaceDescriptor(id: TestIds.block, name: "Points", props: [:]), runtime: runtime)
    block.frame = CGRect(x: 0, y: 0, width: 300, height: 200)
    screen.view.addSubview(block)
    let navigation = UINavigationController(rootViewController: screen)
    show(navigation)
    XCTAssertEqual(runtime.activity(ofSurface: TestIds.block)?.isActive, true)
    navigation.pushViewController(UIViewController(), animated: false)
    spinMainRunLoop()
    XCTAssertEqual(runtime.activity(ofSurface: TestIds.block)?.isActive, false)
    XCTAssertEqual(block.state, .mounting, "covered: still open (iOS keeps the block)")
    navigation.popViewController(animated: false)
    spinMainRunLoop()
    XCTAssertEqual(runtime.activity(ofSurface: TestIds.block)?.isActive, true)
  }

  func test_hostView_removedFromTheWindow_isInactive() throws {
    let screen = UIViewController()
    let block = SurfaceHostView(descriptor: try SurfaceDescriptor(id: TestIds.block, name: "Points", props: [:]), runtime: runtime)
    block.frame = CGRect(x: 0, y: 0, width: 300, height: 200)
    screen.view.addSubview(block)
    show(screen)
    block.removeFromSuperview()
    spinMainRunLoop(0.1)
    XCTAssertEqual(runtime.activity(ofSurface: TestIds.block)?.isActive, false)
  }

  /// A block that leaves its window and re-enters it under a parent that already appeared is active again.
  func test_hostView_reAddedToTheWindow_underAnAppearedParent_isActiveAgain() throws {
    let screen = UIViewController()
    let block = SurfaceHostView(descriptor: try SurfaceDescriptor(id: TestIds.block, name: "Points", props: [:]), runtime: runtime)
    block.frame = CGRect(x: 0, y: 0, width: 300, height: 200)
    screen.view.addSubview(block)
    show(screen)
    XCTAssertEqual(runtime.activity(ofSurface: TestIds.block)?.isActive, true, "precondition: active once shown")
    block.removeFromSuperview()
    spinMainRunLoop(0.1)
    XCTAssertEqual(runtime.activity(ofSurface: TestIds.block)?.isActive, false, "out of the window: inactive")
    screen.view.addSubview(block)
    spinMainRunLoop(0.1)
    XCTAssertNotNil(block.window, "precondition: back in the window")
    XCTAssertEqual(runtime.activity(ofSurface: TestIds.block)?.isActive, true, "back under an appeared parent: active")
  }

  /// Scrolling a block off screen does not change its activity.
  func test_hostView_scrolledOffScreen_staysActive() throws {
    let screen = UIViewController()
    let scroll = UIScrollView(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
    scroll.contentSize = CGSize(width: 390, height: 5000)
    let block = SurfaceHostView(descriptor: try SurfaceDescriptor(id: TestIds.block, name: "Points", props: [:]), runtime: runtime)
    block.frame = CGRect(x: 0, y: 0, width: 300, height: 200)
    scroll.addSubview(block)
    screen.view.addSubview(scroll)
    show(screen)
    scroll.setContentOffset(CGPoint(x: 0, y: 4000), animated: false)
    spinMainRunLoop(0.1)
    XCTAssertEqual(runtime.activity(ofSurface: TestIds.block)?.isActive, true)
  }
}

#endif
