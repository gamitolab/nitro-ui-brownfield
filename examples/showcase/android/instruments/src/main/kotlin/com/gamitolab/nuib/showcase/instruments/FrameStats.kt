package com.gamitolab.nuib.showcase.instruments

import kotlin.math.ceil

/**
 * Frame interval statistics over one recording.
 *
 * Input is one timestamp and one refresh period per frame, in milliseconds. The interval of a frame is its timestamp
 * minus the previous one; the first frame has no interval. Each interval is judged against the period of its own
 * frame, because the display can change rate during a run.
 */
data class FrameStats(
  /** Intervals in the recording (frames minus one). */
  val intervals: Int,
  /** For each interval longer than 1.5 x its period, `round(interval / period) - 1`, summed. */
  val droppedFrames: Int,
  /** Frames the display had time for: intervals plus dropped frames. The denominator of the dropped share. */
  val expectedFrames: Int,
  /** Nearest-rank percentiles of the interval, in ms; null without intervals. */
  val p50Ms: Double?,
  val p90Ms: Double?,
  val p99Ms: Double?,
  val maxMs: Double?,
) {
  /** Dropped frames as a share of expected frames, 0..1; null without intervals. */
  val droppedShare: Double?
    get() = if (expectedFrames == 0) null else droppedFrames.toDouble() / expectedFrames

  companion object {
    fun compute(timestampsMs: DoubleArray, periodsMs: DoubleArray, count: Int = timestampsMs.size): FrameStats {
      require(count <= timestampsMs.size && count <= periodsMs.size) { "one period per timestamp" }
      val intervals = DoubleArray(maxOf(count - 1, 0))
      var dropped = 0
      for (index in 1 until count) {
        val interval = timestampsMs[index] - timestampsMs[index - 1]
        intervals[index - 1] = interval
        dropped += droppedFrames(interval, periodsMs[index])
      }
      intervals.sort()
      return FrameStats(
        intervals = intervals.size,
        droppedFrames = dropped,
        expectedFrames = intervals.size + dropped,
        p50Ms = percentile(intervals, 50.0),
        p90Ms = percentile(intervals, 90.0),
        p99Ms = percentile(intervals, 99.0),
        maxMs = intervals.lastOrNull(),
      )
    }

    /** Frames missed by one interval: 0 up to 1.5 x the period, else `round(interval / period) - 1`, ties away from zero. */
    fun droppedFrames(intervalMs: Double, periodMs: Double): Int {
      if (periodMs <= 0 || intervalMs <= 1.5 * periodMs) return 0
      return Format.roundHalfAwayFromZero(intervalMs / periodMs).toInt() - 1
    }

    /** Nearest-rank percentile of sorted values: the value at rank `ceil(p / 100 x n)`, always a measured interval. */
    fun percentile(sorted: DoubleArray, percent: Double): Double? {
      if (sorted.isEmpty()) return null
      val rank = ceil(percent / 100 * sorted.size).toInt()
      return sorted[rank.coerceIn(1, sorted.size) - 1]
    }

    /** Frames in the last 1,000 ms before `nowMs`, that one included: the frame rate readout, in frames per second. */
    fun frameRate(timestampsMs: DoubleArray, nowMs: Double, count: Int = timestampsMs.size): Int {
      var frames = 0
      for (index in 0 until count) {
        val time = timestampsMs[index]
        if (time > nowMs - 1000 && time <= nowMs) frames++
      }
      return frames
    }
  }
}
