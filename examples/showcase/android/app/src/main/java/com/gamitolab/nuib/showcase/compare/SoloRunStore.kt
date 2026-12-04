package com.gamitolab.nuib.showcase.compare

import com.gamitolab.nuib.showcase.instruments.FrameDeadline
import com.gamitolab.nuib.showcase.instruments.MemoryMath
import com.gamitolab.nuib.showcase.instruments.RunConditions
import com.gamitolab.nuib.showcase.measure.FrameRecorder

/**
 * The last finished solo-run series, in process only, for the result screen and the charts: all six
 * runs with their side, every recorded frame (VSYNC timestamps, total durations, deadlines, periods), the per-run
 * summary, memory at start and end, the manual flag, and the conditions and settings in force.
 */
object SoloRunStore {
  enum class Side(val tag: String, val title: String) { NATIVE("native list", "Native list"), REACT("Nitro UI list", "Nitro UI list") }

  class Run(
    val number: Int,
    val side: Side,
    val frames: FrameRecorder.Frames,
    /** [FrameDeadline] over the run: idle intervals (no frame was due) left out, late ones kept. */
    val summary: FrameDeadline.Summary,
    val memoryStartBytes: Long,
    val memoryEndBytes: Long,
    /** The Nitro UI list was scrolled by hand: the lookup of its scroll view failed. */
    val manual: Boolean,
    /**
     * A frame was asked for on every refresh: a scripted scroll over a non-empty range (not [manual]). The summary,
     * the chart line and its note use it, so no interval of a scripted run is idle.
     */
    val framesDue: Boolean,
  ) {
    val memoryDeltaMB: Double get() = MemoryMath.deltaMB(memoryStartBytes.toDouble(), memoryEndBytes.toDouble())
  }

  class Series(
    val runs: List<Run>,
    val conditions: RunConditions,
    val settings: CompareSettings,
    /** `FrameMetrics.DEADLINE` was used (API 31+); false means the deadline was 1 / display refresh rate. */
    val usesDeadlineMetric: Boolean,
  ) {
    fun runs(side: Side): List<Run> = runs.filter { it.side == side }

    /** The runs of one side pooled: frames, dropped frames and intervals together. */
    fun pooled(side: Side): FrameDeadline.Summary = FrameDeadline.pool(runs(side).map { it.summary })

    /** Mean of the side's per-run memory deltas (start to end of a run), MB, whole process. */
    fun memoryDeltaMB(side: Side): Double? = runs(side).takeIf { it.isNotEmpty() }?.let { list -> list.sumOf { it.memoryDeltaMB } / list.size }

    val anyManual: Boolean get() = runs.any { it.manual }
  }

  /** The last finished series; setting it tells the observers (the charts). Main thread. */
  var last: Series? = null
    set(value) {
      field = value
      changed()
    }

  /** The run in progress, 1 to 6, while a series is being recorded; null otherwise. Main thread. */
  var runInProgress: Int? = null
    set(value) {
      if (field == value) return
      field = value
      changed()
    }

  private val observers = mutableListOf<() -> Unit>()

  fun observe(block: () -> Unit) {
    observers.add(block)
  }

  fun removeObserver(block: () -> Unit) {
    observers.remove(block)
  }

  private fun changed() = observers.toList().forEach { it() }
}
