package com.gamitolab.nuib.showcase.instruments

import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.roundToInt

// The maths behind the charts. Drawing stays in the app; what the drawing is made of lives here,
// pinned by the fixtures both platforms read (`chart-axis.json`, `chart-series.json`, `stage-medians.json`,
// `cycle-deltas.json`, `stamp-selection.json`) and by Android's `android-chart-gaps.json`.

/** One axis of a chart: rounded-out bounds and a "nice" step, so the tick labels are short numbers. */
data class ChartAxis(val lower: Double, val upper: Double, val step: Double) {
  /** The tick values from [lower] to [upper], both included. */
  val ticks: List<Double>
    get() {
      val count = ((upper - lower) / step).roundToInt()
      return (0..count).map { clean(lower + it * step, step) }
    }

  /** Where `value` sits between the bounds, 0..1 inside them. */
  fun fraction(value: Double): Double = (value - lower) / (upper - lower)

  companion object {
    /**
     * The step is 1, 2, 2.5 or 5 times a power of ten: the smallest one whose rounded-out bounds need at most
     * `maxTicks - 1` steps. Equal bounds get an upper bound one unit higher, so a flat series still has an axis.
     */
    fun nice(lower: Double, upper: Double, maxTicks: Int = 5): ChartAxis {
      val high = if (upper > lower) upper else lower + 1
      val intervals = max(maxTicks - 1, 1).toDouble()
      val raw = (high - lower) / intervals
      val magnitude = 10.0.pow(floor(log10(raw)))
      for (multiple in listOf(1.0, 2.0, 2.5, 5.0, 10.0, 20.0, 25.0, 50.0)) {
        val step = multiple * magnitude
        val from = floor(lower / step + 1e-9) * step
        val to = ceil(high / step - 1e-9) * step
        if ((to - from) / step <= intervals + 1e-9) return ChartAxis(clean(from, step), clean(to, step), step)
      }
      return ChartAxis(lower, high, high - lower)
    }

    /** Removes binary noise from a multiple of the step (0.30000000000000004 becomes 0.3). */
    private fun clean(value: Double, step: Double): Double {
      val digits = max(0, -floor(log10(step)).toInt() + 2)
      val scale = 10.0.pow(digits)
      return Format.roundHalfAwayFromZero(value * scale) / scale
    }
  }
}

/** The frame interval line of one solo run. */
object FrameSeries {
  data class Point(
    /** Seconds from the run's first frame to the frame that ends the interval. */
    val timeS: Double,
    val intervalMs: Double,
  )

  /** The line as drawn on Android: runs of points, broken where an interval is an idle gap. */
  data class Line(val segments: List<List<Point>>, val gaps: Int) {
    val points: List<Point> get() = segments.flatten()
  }

  /** One point per interval, as recorded: no smoothing, no averaging. */
  fun points(timestampsMs: DoubleArray): List<Point> {
    if (timestampsMs.isEmpty()) return emptyList()
    val first = timestampsMs[0]
    return (1 until timestampsMs.size).map { Point((timestampsMs[it] - first) / 1_000, timestampsMs[it] - timestampsMs[it - 1]) }
  }

  /**
   * The points of [points], except that an interval [FrameDeadline.classify] calls idle (no frame was due) is not
   * drawn: the line breaks there. Late intervals are drawn. The same rule as the summary and the Compare readouts.
   */
  fun segments(
    vsyncMs: DoubleArray,
    totalsMs: DoubleArray,
    deadlinesMs: DoubleArray,
    periodsMs: DoubleArray,
    /** `INTENDED_VSYNC_TIMESTAMP` per frame; the vsync itself when not given. */
    intendedMs: DoubleArray = vsyncMs,
    /** The summary's flag: a frame was asked for on every refresh (a scripted solo run), so the line never breaks. */
    framesDue: Boolean = false,
  ): Line {
    val segments = mutableListOf<List<Point>>()
    var current = mutableListOf<Point>()
    var gaps = 0
    for (index in 1 until vsyncMs.size) {
      val interval = vsyncMs[index] - vsyncMs[index - 1]
      if (FrameDeadline.classify(index, vsyncMs, intendedMs, totalsMs, deadlinesMs, periodsMs, framesDue) == FrameDeadline.IntervalKind.IDLE) {
        gaps++
        if (current.isNotEmpty()) segments += current
        current = mutableListOf()
      } else {
        current += Point((vsyncMs[index] - vsyncMs[0]) / 1_000, interval)
      }
    }
    if (current.isNotEmpty()) segments += current
    return Line(segments, gaps)
  }

  /** The run a chart draws of a side's runs: the middle one ("run 2 of 3"); null without runs. */
  fun middleRunIndex(count: Int): Int? = if (count > 0) (count - 1) / 2 else null
}

/** The change of each cycle: after a cycle minus after the previous one, cycle 1 minus the baseline, MB. */
fun MemoryMath.cycleDeltasMB(baselineBytes: Double, footprintsBytes: List<Double>): List<Double> =
  (listOf(baselineBytes) + footprintsBytes).zip(footprintsBytes).map { (before, after) -> deltaMB(before, after) }

/**
 * The items a chart draws as one set (spec 1, rule 4: stamped results are never mixed with others): those whose
 * "Not representative" stamp equals the stamp of the last, most recent item. Order is kept.
 */
fun <T> RunConditions.Companion.sameStampAsLast(items: List<T>, conditions: (T) -> RunConditions): List<T> {
  val last = items.lastOrNull() ?: return emptyList()
  val representative = conditions(last).isRepresentative
  return items.filter { conditions(it).isRepresentative == representative }
}
