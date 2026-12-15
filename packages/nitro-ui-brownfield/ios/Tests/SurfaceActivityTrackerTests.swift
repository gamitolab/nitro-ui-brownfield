// The activity rule without UIKit (`SurfaceActivityTracker`). Needs no window and no engine.
// Run with the command in ios/Tests/README.md.
#if NUIB_UNIT_TESTS && DEBUG
import XCTest

@testable import NitroBrownfield

@MainActor
final class SurfaceActivityTrackerTests: XCTestCase {
  private var counter: UInt64 = 0
  private func next() -> UInt64 {
    counter += 1
    return counter
  }

  func test_newTracker_isInactiveWithOrderZero() {
    let tracker = SurfaceActivityTracker()
    XCTAssertEqual(tracker.activity, SurfaceActivity(isActive: false, activatedAt: 0))
  }

  func test_becomingActive_takesTheNextOrder() {
    var tracker = SurfaceActivityTracker()
    XCTAssertTrue(tracker.setActive(true, nextOrder: next))
    XCTAssertEqual(tracker.activity, SurfaceActivity(isActive: true, activatedAt: 1))
  }

  func test_becomingInactive_keepsTheOrder() {
    var tracker = SurfaceActivityTracker()
    _ = tracker.setActive(true, nextOrder: next)
    XCTAssertTrue(tracker.setActive(false, nextOrder: next))
    XCTAssertEqual(tracker.activity, SurfaceActivity(isActive: false, activatedAt: 1))
  }

  func test_sameValue_isNoChange_andTakesNoOrder() {
    var tracker = SurfaceActivityTracker()
    XCTAssertFalse(tracker.setActive(false, nextOrder: next))
    _ = tracker.setActive(true, nextOrder: next)
    XCTAssertFalse(tracker.setActive(true, nextOrder: next))
    XCTAssertEqual(counter, 1)
  }

  func test_reactivation_takesANewHigherOrder() {
    var a = SurfaceActivityTracker()
    var b = SurfaceActivityTracker()
    _ = a.setActive(true, nextOrder: next)  // A shown
    _ = a.setActive(false, nextOrder: next)  // B pushed over A
    _ = b.setActive(true, nextOrder: next)
    XCTAssertGreaterThan(b.activity.activatedAt, a.activity.activatedAt)
    _ = b.setActive(false, nextOrder: next)  // pop
    _ = a.setActive(true, nextOrder: next)
    XCTAssertGreaterThan(a.activity.activatedAt, b.activity.activatedAt)
  }

  // A full-screen presentation over the surface keeps its order, like an Activity-wide pause on Android.

  /// Two blocks under a full-screen cover; on dismissal UIKit reports them in its own order (s1, then s2): both keep
  /// their numbers, so the later one before the cover is still the later one.
  func test_fullScreenCoverKeepsEveryOrder() {
    var s1 = SurfaceActivityTracker()
    var s2 = SurfaceActivityTracker()
    _ = s2.setActive(true, coveredByPresentation: false, nextOrder: next)  // s2 became active first
    _ = s1.setActive(true, coveredByPresentation: false, nextOrder: next)  // s1 later: s1 is the latest
    let before = [s1.activity.activatedAt, s2.activity.activatedAt]
    _ = s1.setActive(false, coveredByPresentation: true, nextOrder: next)
    _ = s2.setActive(false, coveredByPresentation: true, nextOrder: next)
    _ = s2.setActive(true, coveredByPresentation: false, nextOrder: next)
    _ = s1.setActive(true, coveredByPresentation: false, nextOrder: next)
    XCTAssertEqual([s1.activity.activatedAt, s2.activity.activatedAt], before)
    XCTAssertGreaterThan(s1.activity.activatedAt, s2.activity.activatedAt)
    XCTAssertEqual(counter, 2)
  }

  /// The kept order is used once: after a later push over the surface it is renumbered again.
  func test_theKeptOrderIsUsedOnce() {
    var s = SurfaceActivityTracker()
    _ = s.setActive(true, coveredByPresentation: false, nextOrder: next)
    _ = s.setActive(false, coveredByPresentation: true, nextOrder: next)
    _ = s.setActive(true, coveredByPresentation: false, nextOrder: next)
    let kept = s.activity.activatedAt
    _ = s.setActive(false, coveredByPresentation: false, nextOrder: next)
    _ = s.setActive(true, coveredByPresentation: false, nextOrder: next)
    XCTAssertGreaterThan(s.activity.activatedAt, kept)
  }

  /// A surface that was never active has nothing to keep: its first activation takes a number.
  func test_aCoverBeforeTheFirstActivationKeepsNothing() {
    var s = SurfaceActivityTracker()
    _ = s.setActive(false, coveredByPresentation: true, nextOrder: next)
    _ = s.setActive(true, coveredByPresentation: false, nextOrder: next)
    XCTAssertEqual(s.activity, SurfaceActivity(isActive: true, activatedAt: 1))
  }
}
#endif
