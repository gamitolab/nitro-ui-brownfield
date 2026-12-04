package com.gamitolab.nuib.showcase.measure

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import com.gamitolab.nuib.showcase.instruments.RunConditions
import com.gamitolab.nuib.showcase.instruments.ShowTime

/** The Activity behind a view's context, if any. */
fun Context.findActivity(): Activity? {
  var current: Context? = this
  while (current is ContextWrapper) {
    if (current is Activity) return current
    current = current.baseContext
  }
  return null
}

/** Observers of a process-wide store; main thread only. */
open class Observable {
  private val observers = mutableListOf<() -> Unit>()

  fun observe(block: () -> Unit) {
    observers.add(block)
  }

  fun removeObserver(block: () -> Unit) {
    observers.remove(block)
  }

  protected fun changed() = observers.toList().forEach { it() }
}

/**
 * The mount and close cycles of this process, one store for the lifecycle inspector
 * and the memory chart: the last finished run with the baseline sampled before cycle 1 and its conditions,
 * and the run in progress. Written by `CycleRunner`. In memory only, main thread only.
 */
object CycleStore : Observable() {
  /** One cycle: memory after the close (bytes), hosts still live and host objects still reachable after a GC hint. */
  data class Cycle(val pssBytes: Long, val liveHosts: Int, val reachableHosts: Int)

  class Result(val baselineBytes: Long?, val cycles: List<Cycle>, val conditions: RunConditions)

  enum class Phase(val title: String) { MOUNTING("mounting"), LIVE("live"), CLOSED("closed") }

  class Progress(val cycle: Int, val total: Int, val phase: Phase)

  var last: Result? = null
    set(value) {
      field = value
      changed()
    }

  var progress: Progress? = null
    set(value) {
      field = value
      changed()
    }
}

/**
 * Warm samples of show to first frame taken in this process: every warm sample of `TrailCard`,
 * the surface whose cold samples [ColdSampleStore] keeps, with the conditions it was taken under; the last
 * [CAPACITY]. "Record 10 warm samples" on the show-to-first-frame chart fills it in one run. In memory only, main thread only.
 */
object WarmSampleStore : Observable() {
  const val SURFACE = "TrailCard"
  const val CAPACITY = 10

  class Entry(val sample: ShowTime.Sample, val conditions: RunConditions)

  var entries: List<Entry> = emptyList()
    private set

  /** The sample being recorded by "Record 10 warm samples", 1 to 10; null when no recording runs. */
  var recording: Int? = null
    set(value) {
      field = value
      changed()
    }

  fun add(sample: ShowTime.Sample, conditions: RunConditions) {
    if (sample.kind != ShowTime.Kind.WARM) return
    entries = (entries + Entry(sample, conditions)).takeLast(CAPACITY)
    changed()
  }
}
