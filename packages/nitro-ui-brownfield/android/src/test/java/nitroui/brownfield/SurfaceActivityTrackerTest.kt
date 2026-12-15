// The activity rule without Android classes (`SurfaceActivityTracker`), including that the activation order is kept
// across Activity-wide and app-wide events. Plain JUnit 4 on the JVM; no Robolectric, no device. How the hosts feed
// the tracker (lifecycle, hidden, visibility) needs an emulator.
package nitroui.brownfield

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SurfaceActivityTrackerTest {
  private var counter = 0L
  private val next: () -> Long = { ++counter }

  @Test fun aNewTrackerIsInactiveWithOrderZero() {
    assertEquals(SurfaceActivity(isActive = false, activatedAt = 0L), SurfaceActivityTracker().activity)
  }

  @Test fun becomingActiveTakesTheNextOrder() {
    val tracker = SurfaceActivityTracker()
    assertTrue(tracker.update(isActive = true, activityWide = false, nextOrder = next))
    assertEquals(SurfaceActivity(true, 1L), tracker.activity)
  }

  @Test fun theSameValueIsNoChangeAndTakesNoOrder() {
    val tracker = SurfaceActivityTracker()
    assertFalse(tracker.update(isActive = false, activityWide = false, nextOrder = next))
    tracker.update(isActive = true, activityWide = false, nextOrder = next)
    assertFalse(tracker.update(isActive = true, activityWide = false, nextOrder = next))
    assertEquals(1L, counter)
  }

  /** A fragment replaced with a back stack, then popped: a surface shown again is renumbered. */
  @Test fun aFragmentLevelPauseRenumbersOnTheNextActivation() {
    val a = SurfaceActivityTracker()
    val b = SurfaceActivityTracker()
    a.update(true, false, next)
    a.update(false, activityWide = false, nextOrder = next)
    b.update(true, false, next)
    assertTrue(b.activity.activatedAt > a.activity.activatedAt)
    b.update(false, false, next)
    a.update(true, false, next)
    assertTrue(a.activity.activatedAt > b.activity.activatedAt)
  }

  /** Hidden and shown again (tabs with `hide`/`show`): a real transition, renumbered. */
  @Test fun hiddenThenShownIsRenumbered() {
    val tab = SurfaceActivityTracker()
    tab.update(true, false, next)
    val first = tab.activity.activatedAt
    tab.update(false, activityWide = false, nextOrder = next)
    tab.update(true, false, next)
    assertTrue(tab.activity.activatedAt > first)
  }

  /** App to background and back, two surfaces resumed in container order: both keep their numbers and their order. */
  @Test fun backgroundKeepsEveryOrder() {
    val s1 = SurfaceActivityTracker()
    val s2 = SurfaceActivityTracker()
    s2.update(true, false, next) // s2 became active first
    s1.update(true, false, next) // s1 later: s1 is the latest
    val before = listOf(s1.activity.activatedAt, s2.activity.activatedAt)
    // Background: both pause because the Activity pauses; foreground: they resume in container order (s1, s2).
    s1.update(false, activityWide = true, nextOrder = next)
    s2.update(false, activityWide = true, nextOrder = next)
    s1.update(true, false, next)
    s2.update(true, false, next)
    assertEquals(before, listOf(s1.activity.activatedAt, s2.activity.activatedAt))
    assertTrue(s1.activity.activatedAt > s2.activity.activatedAt)
    assertEquals(2L, counter)
  }

  /**
   * Configuration change: the session (and so its tracker) survives in `SurfaceSessionStore`; the old fragment pauses
   * while its Activity is changing configurations, the new one resumes. Split-screen entry is the same event.
   */
  @Test fun configurationChangeKeepsTheOrder() {
    val s = SurfaceActivityTracker()
    s.update(true, false, next)
    val before = s.activity
    s.update(false, activityWide = true, nextOrder = next)
    s.update(true, false, next)
    assertEquals(before, s.activity)
  }

  /** The kept order is used once: after a later fragment-level pause the surface is renumbered again. */
  @Test fun theKeptOrderIsUsedOnce() {
    val s = SurfaceActivityTracker()
    s.update(true, false, next)
    s.update(false, activityWide = true, nextOrder = next)
    s.update(true, false, next)
    val kept = s.activity.activatedAt
    s.update(false, activityWide = false, nextOrder = next)
    s.update(true, false, next)
    assertTrue(s.activity.activatedAt > kept)
  }

  /** A surface that was never active has nothing to keep: its first activation takes a number. */
  @Test fun anActivityWideEventBeforeTheFirstActivationKeepsNothing() {
    val s = SurfaceActivityTracker()
    s.update(false, activityWide = true, nextOrder = next)
    s.update(true, false, next)
    assertEquals(SurfaceActivity(true, 1L), s.activity)
  }

  /** Becoming inactive keeps the number, so the order can still be compared while the surface is covered. */
  @Test fun inactiveKeepsTheNumber() {
    val s = SurfaceActivityTracker()
    s.update(true, false, next)
    s.update(false, activityWide = false, nextOrder = next)
    assertEquals(SurfaceActivity(false, 1L), s.activity)
  }
}
