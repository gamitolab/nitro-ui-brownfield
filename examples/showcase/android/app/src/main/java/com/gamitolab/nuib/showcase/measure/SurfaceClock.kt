package com.gamitolab.nuib.showcase.measure

import android.os.SystemClock
import android.view.Choreographer
import com.gamitolab.nuib.showcase.instruments.ShowTime
import nitroui.brownfield.BootStage
import nitroui.brownfield.StageOutcome
import nitroui.brownfield.StageTiming
import nitroui.brownfield.SurfaceState
import nitroui.brownfield.SurfaceTimings

/**
 * Time to show one surface, on `SystemClock.elapsedRealtimeNanos`.
 *
 * The host calls [markRequested] just before it creates the host view (t0), then forwards its listener calls. t1 is
 * taken when the state becomes live; t2 inside the first `Choreographer.FrameCallback` after t1. The sample is made
 * once both t2 and the host's `SurfaceTimings` are in, in whichever order they arrive. Main thread only.
 */
class SurfaceClock(private val onSample: (ShowTime.Sample) -> Unit) {
  private var t0Ns: Long? = null
  private var t1Ns: Long? = null
  private var t2Ns: Long? = null
  private var timings: SurfaceTimings? = null
  var sample: ShowTime.Sample? = null
    private set

  fun markRequested() {
    t0Ns = SystemClock.elapsedRealtimeNanos()
  }

  fun onStateChanged(state: SurfaceState) {
    if (state != SurfaceState.Live || t0Ns == null || t1Ns != null) return
    t1Ns = SystemClock.elapsedRealtimeNanos()
    Choreographer.getInstance().postFrameCallback {
      t2Ns = SystemClock.elapsedRealtimeNanos()
      finish()
    }
  }

  fun onTimings(timings: SurfaceTimings) {
    this.timings = timings
    finish()
  }

  private fun finish() {
    if (sample != null) return
    val t0 = t0Ns ?: return
    val t1 = t1Ns ?: return
    val t2 = t2Ns ?: return
    val timings = timings ?: return
    val made = ShowTime.sample(t0, t1, t2, timings.boot.map(::timing), timing(timings.mount)) ?: return
    sample = made
    onSample(made)
  }

  private fun timing(timing: StageTiming) = ShowTime.StageTiming(stage(timing.stage), outcome(timing.outcome))

  private fun stage(stage: BootStage): ShowTime.Stage =
    when (stage) {
      BootStage.CREATE_HERMES -> ShowTime.Stage.CREATE_HERMES
      BootStage.PREPARE_BYTECODE -> ShowTime.Stage.PREPARE_BYTECODE
      BootStage.EVALUATE -> ShowTime.Stage.EVALUATE
      BootStage.MOUNT -> ShowTime.Stage.MOUNT
    }

  private fun outcome(outcome: StageOutcome): ShowTime.Outcome =
    when (outcome) {
      is StageOutcome.Ran -> ShowTime.Outcome.Ran(outcome.durationMs)
      StageOutcome.AlreadyDone -> ShowTime.Outcome.AlreadyDone
      is StageOutcome.MergedInto -> ShowTime.Outcome.MergedInto(stage(outcome.stage))
      is StageOutcome.Failed -> ShowTime.Outcome.Failed(outcome.durationMs)
      StageOutcome.NotReached -> ShowTime.Outcome.NotReached
    }
}
