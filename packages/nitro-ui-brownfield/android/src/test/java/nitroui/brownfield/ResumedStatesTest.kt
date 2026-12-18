// Whether a plain Activity is resumed (`ResumedStates`), as hosts in such an Activity read it, without Android
// classes. Plain JUnit 4 on the JVM. How the callbacks feed it and how a host reads it needs an emulator.
package nitroui.brownfield

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ResumedStatesTest {
  private val activity = Any()

  @Test fun aCreatedActivityIsNotResumedUntilItResumes() {
    val states = ResumedStates<Any>()
    states.created(activity)
    assertFalse(states.isResumed(activity))
    states.resumed(activity)
    assertTrue(states.isResumed(activity))
    states.paused(activity)
    assertFalse(states.isResumed(activity))
  }

  /** Resumed before the callbacks were registered: counts as resumed until its next pause. */
  @Test fun anActivityNeverHeardOfCountsAsResumed() {
    val states = ResumedStates<Any>()
    assertTrue(states.isResumed(activity))
    states.paused(activity)
    assertFalse(states.isResumed(activity))
  }

  @Test fun observersHearResumesAndPausesOfTheirActivityOnly_afterTheStateChanged() {
    val states = ResumedStates<Any>()
    val other = Any()
    val heard = mutableListOf<Boolean>()
    states.created(activity)
    states.observe(activity) { heard.add(states.isResumed(activity)) }
    states.resumed(activity)
    states.resumed(other)
    states.paused(other)
    states.paused(activity)
    assertEquals(listOf(true, false), heard)
  }

  @Test fun aStoppedObserverHearsNothing() {
    val states = ResumedStates<Any>()
    var calls = 0
    val stop = states.observe(activity) { calls++ }
    states.resumed(activity)
    stop()
    states.paused(activity)
    assertEquals(1, calls)
  }

  /** An observer may stop itself while it is called. */
  @Test fun anObserverCanStopDuringTheCall() {
    val states = ResumedStates<Any>()
    var calls = 0
    var stop: () -> Unit = {}
    stop = states.observe(activity) {
      calls++
      stop()
    }
    states.resumed(activity)
    states.paused(activity)
    assertEquals(1, calls)
  }

  @Test fun aDestroyedActivityIsForgottenWithItsObservers() {
    val states = ResumedStates<Any>()
    var calls = 0
    states.created(activity)
    states.observe(activity) { calls++ }
    states.destroyed(activity)
    assertTrue("forgotten: back to the default", states.isResumed(activity))
    states.resumed(activity)
    assertEquals(0, calls)
  }
}
