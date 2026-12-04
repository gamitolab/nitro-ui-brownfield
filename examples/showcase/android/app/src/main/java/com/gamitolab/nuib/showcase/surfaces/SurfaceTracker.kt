package com.gamitolab.nuib.showcase.surfaces

import com.gamitolab.nuib.showcase.instruments.ShowTime
import com.gamitolab.nuib.showcase.measure.ConditionsProbe
import com.gamitolab.nuib.showcase.measure.SurfaceClock
import com.gamitolab.nuib.showcase.measure.WarmSampleStore
import com.gamitolab.nuib.showcase.measure.findActivity
import android.view.View
import androidx.fragment.app.Fragment
import java.lang.ref.WeakReference
import java.util.UUID
import nitroui.brownfield.SurfaceHost
import nitroui.brownfield.SurfaceHostListener
import nitroui.brownfield.SurfaceState
import nitroui.brownfield.SurfaceTimings

/**
 * Every surface host the app opened, by weak reference, with its last reported state. It feeds the live count of the
 * Surfaces screen and the lifecycle inspector. A host the app released stays reachable until the garbage collector
 * frees it; the last [HISTORY_LIMIT] records are kept after that, so the inspector can show them as released.
 * Main thread only.
 */
object SurfaceRegistry {
  const val HISTORY_LIMIT = 12

  class Record(val name: String, host: SurfaceHost) {
    val id: UUID = UUID.randomUUID()
    private val ref = WeakReference(host)
    val host: SurfaceHost? get() = ref.get()
    var state: SurfaceState = SurfaceState.Described
      internal set
    var showMs: Double? = null
      internal set
  }

  private val records = mutableListOf<Record>()
  private val observers = mutableListOf<() -> Unit>()

  val all: List<Record> get() = records.toList()

  /** Hosts whose object still exists. */
  val reachable: List<Record> get() = records.filter { it.host != null }

  /**
   * Hosts in state live (a covered surface stays live) that still belong to the current screens. After the Activity
   * is re-created (a night-mode switch), the host objects of the old views report no state change and stay reachable
   * until the garbage collector frees them, so a host counts only while its view is attached or its fragment added.
   */
  val live: List<Record> get() = reachable.filter { it.state == SurfaceState.Live && it.host?.let(::isCurrent) == true }

  private fun isCurrent(host: SurfaceHost): Boolean =
    when (host) {
      is View -> host.isAttachedToWindow
      is Fragment -> host.isAdded
      else -> true
    }

  internal fun add(record: Record) {
    records.add(record)
    changed()
  }

  internal fun changed() {
    while (records.size > HISTORY_LIMIT) {
      val index = records.indexOfFirst { it.host == null }
      if (index < 0) break
      records.removeAt(index)
    }
    observers.toList().forEach { it() }
  }

  fun observe(block: () -> Unit) {
    observers.add(block)
  }

  fun removeObserver(block: () -> Unit) {
    observers.remove(block)
  }

  /** Tells observers that something changed; called after hosts may have been freed. */
  fun sweep() = changed()
}

/**
 * The listener of one host: keeps its state, forwards it to the registry, and times how long it took to show.
 * The screen that owns the host keeps the tracker.
 *
 * Call [willCreateHost] just before creating the host (t0), then [attach].
 */
class SurfaceTracker(val name: String) : SurfaceHostListener {
  private var record: SurfaceRegistry.Record? = null
  var state: SurfaceState = SurfaceState.Described
    private set

  /** Called on every state change, after the registry. */
  var onState: ((SurfaceState) -> Unit)? = null

  /** Called once, when the time-to-show sample is ready. */
  var onSample: ((ShowTime.Sample) -> Unit)? = null

  /** Called when the host reports its `SurfaceTimings` (the boot stages it waited for and its mount). */
  var onTimings: ((SurfaceTimings) -> Unit)? = null

  /** The host's view, for the conditions of a warm sample (its Activity). */
  private var hostView: WeakReference<View>? = null

  private val clock = SurfaceClock { sample ->
    record?.showMs = sample.totalMs
    SurfaceRegistry.sweep()
    // Every warm sample of the surface whose cold samples are kept goes to the warm store of the charts.
    if (name == WarmSampleStore.SURFACE && sample.kind == ShowTime.Kind.WARM) {
      hostView?.get()?.context?.findActivity()?.let { WarmSampleStore.add(sample, ConditionsProbe.current(it)) }
    }
    onSample?.invoke(sample)
  }

  fun willCreateHost() = clock.markRequested()

  /** Sets this tracker as the host's listener. `setListener` is the host type's own `listener` property. */
  fun attach(host: SurfaceHost, setListener: (SurfaceHostListener) -> Unit) {
    setListener(this)
    hostView = (host as? View)?.let { WeakReference(it) }
    state = host.state
    val made = SurfaceRegistry.Record(name, host)
    made.state = host.state
    record = made
    SurfaceRegistry.add(made)
  }

  override fun onSurfaceStateChanged(host: SurfaceHost, state: SurfaceState) {
    this.state = state
    record?.state = state
    clock.onStateChanged(state)
    SurfaceRegistry.changed()
    onState?.invoke(state)
  }

  override fun onSurfaceTimings(host: SurfaceHost, timings: SurfaceTimings) {
    clock.onTimings(timings)
    onTimings?.invoke(timings)
  }
}
