// `onRuntimeWillDestroy`, `onRuntimeReady` and `onSurfaceActivityChanged` of `BrownfieldRuntimeListener` have empty
// default implementations, so a listener written before them still compiles and still receives states. Plain JUnit 4
// on the JVM; no device. The order of the real notifications (will-destroy before the runtime closes, ready after,
// generation) needs a real `JSRuntime`, so an emulator.
package nitroui.brownfield

import org.junit.Assert.assertEquals
import org.junit.Test

class BrownfieldRuntimeListenerTest {
  /** Written against the listener as it was before the additions: only an earlier callback. */
  private class StateOnly : BrownfieldRuntimeListener {
    val states = mutableListOf<RuntimeState>()

    override fun onRuntimeStateChanged(state: RuntimeState) {
      states.add(state)
    }
  }

  @Test fun aListenerWrittenBeforeTheAdditionsStillReceivesStates() {
    val listener = StateOnly()
    listener.onRuntimeStateChanged(RuntimeState.Ready)
    assertEquals(listOf<RuntimeState>(RuntimeState.Ready), listener.states)
  }

  @Test fun theNewCallbacksDefaultToDoingNothing() {
    val listener: BrownfieldRuntimeListener = StateOnly()
    listener.onRuntimeWillDestroy(1L)
    listener.onRuntimeReady(2L)
    listener.onSurfaceActivityChanged("3f0c0d3e-6a55-4a8f-9c43-0c7e3b7f2a10", SurfaceActivity(isActive = true, activatedAt = 1L))
    listener.onSurfaceActivityChanged("3f0c0d3e-6a55-4a8f-9c43-0c7e3b7f2a10", null)
    assertEquals(emptyList<RuntimeState>(), (listener as StateOnly).states)
  }

  @Test fun surfaceActivityIsAValue() {
    assertEquals(SurfaceActivity(true, 4L), SurfaceActivity(isActive = true, activatedAt = 4L))
    assertEquals(SurfaceActivity(false, 4L), SurfaceActivity(true, 4L).copy(isActive = false))
  }
}
