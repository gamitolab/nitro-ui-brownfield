package com.gamitolab.nuib.showcase.surfaces

import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import com.gamitolab.nuib.showcase.measure.WarmSampleStore
import com.gamitolab.showcaseui.TrailCard
import nitroui.brownfield.SurfaceHostView
import nitroui.brownfield.SurfaceState

/**
 * "Record 10 warm samples" (warm, 10 samples per run): with the runtime ready, mount a `TrailCard`
 * in the tray, wait for its time-to-show sample (t2 and its `SurfaceTimings`), close and remove it, wait 300 ms, and
 * again until [count] samples. Each warm sample reaches [WarmSampleStore] through its [SurfaceTracker]. A host that
 * gives no sample within 10 s ends the run. Main thread only.
 */
class WarmRunner(private val tray: FrameLayout) {
  private val handler = Handler(Looper.getMainLooper())
  private var generation = 0
  private var host: SurfaceHostView? = null

  val isRunning: Boolean get() = WarmSampleStore.recording != null

  fun run(count: Int = WarmSampleStore.CAPACITY, done: (Boolean) -> Unit) {
    if (isRunning) return
    val run = ++generation
    next(1, count, run, done)
  }

  fun cancel() {
    generation++
    handler.removeCallbacksAndMessages(null)
    closeHost()
    if (isRunning) WarmSampleStore.recording = null
  }

  private fun next(index: Int, count: Int, run: Int, done: (Boolean) -> Unit) {
    if (run != generation) return
    if (index > count) {
      WarmSampleStore.recording = null
      done(true)
      return
    }
    WarmSampleStore.recording = index
    val tracker = SurfaceTracker(WarmSampleStore.SURFACE)
    tracker.willCreateHost()
    val host = TrailCard.view(tray.context, trailId = 1.0, units = TrailCard.Units.KM)
    host.id = View.generateViewId()
    host.isSaveEnabled = false
    tracker.onSample = {
      handler.removeCallbacksAndMessages(null)
      closeHost()
      handler.postDelayed({ next(index + 1, count, run, done) }, 300)
    }
    tracker.onState = { state ->
      if (state is SurfaceState.Failed) fail(run, done)
    }
    tracker.attach(host) { host.listener = it }
    this.host = host
    tray.addView(host, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    handler.postDelayed({ fail(run, done) }, 10_000)
  }

  private fun fail(run: Int, done: (Boolean) -> Unit) {
    if (run != generation) return
    generation++
    handler.removeCallbacksAndMessages(null)
    closeHost()
    WarmSampleStore.recording = null
    done(false)
  }

  private fun closeHost() {
    host?.let {
      it.close()
      tray.removeView(it)
    }
    host = null
    SurfaceRegistry.sweep()
  }
}
