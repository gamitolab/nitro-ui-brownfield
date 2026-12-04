package com.gamitolab.nuib.showcase.surfaces

import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import com.gamitolab.nuib.showcase.measure.ConditionsProbe
import com.gamitolab.nuib.showcase.measure.CycleStore
import com.gamitolab.nuib.showcase.measure.MemorySampler
import com.gamitolab.nuib.showcase.measure.findActivity
import com.gamitolab.showcaseui.TrailCard
import java.lang.ref.WeakReference
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import nitroui.brownfield.BrownfieldRuntime
import nitroui.brownfield.SurfaceState

/**
 * Mount and unmount cycles. Before cycle 1 it samples the baseline footprint (after a GC
 * hint). One cycle: create a `TrailCard` host in the tray, wait for `live`, wait 500 ms, `close()` and remove it, ask
 * the JavaScript engine to collect, wait 500 ms, give the garbage collector a hint, sample the process memory
 * (`totalPss`, off the main thread). After each cycle it also records the hosts still `live` (must be 0) and the host
 * objects still reachable (weak references that are not cleared, after the GC hint).
 *
 * The JavaScript collection is what makes the sample mean "memory the cycle left behind". A closed surface's React
 * tree and its native views are garbage, but they stay in memory until the JavaScript engine collects them, and the
 * engine collects by its own heap thresholds, not after each close. Without the request the chart draws that garbage
 * piling up (issue #18).
 *
 * The run in progress and the finished run go to [CycleStore], which the lifecycle inspector and the memory chart
 * both read; only one run happens at a time in the process.
 *
 * A main-thread state machine on a [Handler]; [cancel] stops it and closes the host in flight. Main thread only.
 */
class CycleRunner(private val tray: FrameLayout) {
  /** The footprint before cycle 1, after a GC hint; null until sampled. */
  var baselineBytes: Long? = null
    private set

  private val handler = Handler(Looper.getMainLooper())
  private val sampler: ExecutorService = Executors.newSingleThreadExecutor()
  private var hosts = mutableListOf<WeakReference<nitroui.brownfield.SurfaceHostView>>()
  private var cycles = mutableListOf<CycleStore.Cycle>()
  // False for the 100-cycle long check, which the memory chart (20 cycles) does not draw.
  private var keep = true
  private var total = 0
  private var generation = 0
  var isRunning = false
    private set

  /** Runs the cycles; `done` gets null when a host does not reach `live` within 10 s (the run is discarded). */
  fun run(count: Int = 20, keep: Boolean = true, progress: (Int) -> Unit, done: (List<CycleStore.Cycle>?) -> Unit) {
    if (isRunning || CycleStore.progress != null) return
    this.keep = keep
    isRunning = true
    hosts = mutableListOf()
    cycles = mutableListOf()
    baselineBytes = null
    total = count
    val run = ++generation
    CycleStore.progress = CycleStore.Progress(1, total, CycleStore.Phase.MOUNTING)
    Runtime.getRuntime().gc()
    sampler.execute {
      val pss = MemorySampler.totalPssBytes()
      handler.post {
        if (run != generation) return@post
        baselineBytes = pss
        cycle(1, run, progress, done)
      }
    }
  }

  /** Stops the run without calling back, closing the host in flight. */
  fun cancel() {
    generation++
    handler.removeCallbacksAndMessages(null)
    hosts.mapNotNull { it.get() }.forEach { it.close(); tray.removeView(it) }
    if (isRunning) CycleStore.progress = null
    isRunning = false
  }

  fun shutdown() {
    cancel()
    sampler.shutdown()
  }

  private fun cycle(index: Int, run: Int, progress: (Int) -> Unit, done: (List<CycleStore.Cycle>?) -> Unit) {
    CycleStore.progress = CycleStore.Progress(index, total, CycleStore.Phase.MOUNTING)
    val tracker = SurfaceTracker("TrailCard")
    tracker.willCreateHost()
    val host = TrailCard.view(tray.context, trailId = 1.0, units = TrailCard.Units.KM)
    host.id = View.generateViewId()
    host.isSaveEnabled = false
    tracker.attach(host) { host.listener = it }
    tray.addView(host, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    hosts.add(WeakReference(host))
    val ref = WeakReference(host)
    waitForLive(tracker, 0, run) { live ->
      if (!live) {
        ref.get()?.let { it.close(); tray.removeView(it) }
        finish(run, null, done)
        return@waitForLive
      }
      CycleStore.progress = CycleStore.Progress(index, total, CycleStore.Phase.LIVE)
      later(500, run) {
        ref.get()?.let { it.close(); tray.removeView(it) }
        SurfaceRegistry.sweep()
        // The collection runs on the JavaScript queue, after the unmount `close()` asked for.
        BrownfieldRuntime.handleMemoryPressure()
        CycleStore.progress = CycleStore.Progress(index, total, CycleStore.Phase.CLOSED)
        later(500, run) {
          Runtime.getRuntime().gc()
          sampler.execute {
            val pss = MemorySampler.totalPssBytes()
            handler.post {
              if (run != generation) return@post
              SurfaceRegistry.sweep()
              val alive = hosts.mapNotNull { it.get() }
              cycles.add(CycleStore.Cycle(pss, alive.count { it.state == SurfaceState.Live }, alive.size))
              progress(index)
              if (index < total) cycle(index + 1, run, progress, done) else finish(run, cycles.toList(), done)
            }
          }
        }
      }
    }
  }

  private fun finish(run: Int, result: List<CycleStore.Cycle>?, done: (List<CycleStore.Cycle>?) -> Unit) {
    if (run != generation) return
    isRunning = false
    CycleStore.progress = null
    val activity = tray.context.findActivity()
    if (keep && result != null && activity != null) CycleStore.last = CycleStore.Result(baselineBytes, result, ConditionsProbe.current(activity))
    done(result)
  }

  private fun waitForLive(tracker: SurfaceTracker, attempt: Int, run: Int, then: (Boolean) -> Unit) {
    when (tracker.state) {
      SurfaceState.Live -> then(true)
      is SurfaceState.Failed, SurfaceState.Closed -> then(false)
      else -> if (attempt >= 500) then(false) else later(20, run) { waitForLive(tracker, attempt + 1, run, then) }
    }
  }

  private fun later(ms: Long, run: Int, block: () -> Unit) {
    handler.postDelayed({ if (run == generation) block() }, ms)
  }
}
