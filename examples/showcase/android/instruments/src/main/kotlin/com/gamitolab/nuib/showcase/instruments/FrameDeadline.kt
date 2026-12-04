package com.gamitolab.nuib.showcase.instruments

import kotlin.math.ceil

/**
 * Android's frame statistics from `FrameMetrics` (the Android rule).
 *
 * Android reports only frames that render. Each frame carries its own refresh period (the display's period when its
 * metrics arrive), so a change of refresh rate mid-run is followed frame by frame. Lateness belongs to the late frame:
 * - a frame is late when `TOTAL_DURATION > deadline` (`DEADLINE` from API 31, its period below);
 * - a late frame drops `ceil((TOTAL_DURATION - deadline) / its own period)` frames, counted once, on that frame.
 *
 * The interval between two `VSYNC_TIMESTAMP`s that ends at frame k is:
 * - late when frame k is late (never idle);
 * - idle when no frame was due in it: frame k's `INTENDED_VSYNC_TIMESTAMP` came more than
 *   `(1 + dropped(frame k-1)) x period(k) + period(k) / 2` after frame k-1's `VSYNC_TIMESTAMP` (the app asked for no
 *   frame on those vsyncs);
 * - otherwise due: a frame was asked for; the interval is kept, however long.
 * With `framesDue` (a scripted solo run asks for a frame on every refresh) no interval is idle: the intended-vsync test
 * cannot tell "no frame asked for" from "the main thread missed vsyncs and the frame was rescheduled", so every
 * interval not ending at a late frame is due. Dropped frames stay per late frame either way.
 * Late and due intervals are kept for percentiles and the chart line; idle ones are left out and break the line.
 */
object FrameDeadline {
  /** Late: the frame took longer than its deadline. */
  fun isLate(totalMs: Double, deadlineMs: Double): Boolean = totalMs > deadlineMs

  /** Frames dropped by one frame: 0 when on time, else `ceil((total - deadline) / period)`; 0 without a period. */
  fun droppedFrames(totalMs: Double, deadlineMs: Double, periodMs: Double): Int {
    if (periodMs <= 0 || !isLate(totalMs, deadlineMs)) return 0
    return ceil((totalMs - deadlineMs) / periodMs).toInt()
  }

  /**
   * True when no frame was due: `intendedGapMs` (this frame's intended vsync minus the earlier frame's vsync) is longer
   * than the frames the earlier frame accounts for, `(1 + earlierDropped) x period`, by more than half a period.
   * `periodMs` is this frame's own period.
   */
  fun isIdle(intendedGapMs: Double, earlierDropped: Int, periodMs: Double): Boolean =
    periodMs > 0 && intendedGapMs > (1 + earlierDropped) * periodMs + periodMs / 2

  /** What the interval ending at frame `index` (from frame `index - 1`) was. */
  enum class IntervalKind { DUE, LATE, IDLE }

  fun classify(
    index: Int,
    vsyncMs: DoubleArray,
    intendedMs: DoubleArray,
    totalsMs: DoubleArray,
    deadlinesMs: DoubleArray,
    periodsMs: DoubleArray,
    /** A frame was asked for on every refresh (a scripted solo run): nothing is idle. */
    framesDue: Boolean = false,
  ): IntervalKind {
    require(index > 0) { "an interval ends at a frame after the first" }
    if (isLate(totalsMs[index], deadlinesMs[index])) return IntervalKind.LATE
    if (framesDue) return IntervalKind.DUE
    val earlierDropped = droppedFrames(totalsMs[index - 1], deadlinesMs[index - 1], periodsMs[index - 1])
    return if (isIdle(intendedMs[index] - vsyncMs[index - 1], earlierDropped, periodsMs[index])) IntervalKind.IDLE else IntervalKind.DUE
  }

  /** Statistics over frames `from until count` of one recording, all in ms. */
  data class Summary(
    /** Frames in the range: the M of "N of M". */
    val frames: Int,
    val lateFrames: Int,
    /** Sum of [droppedFrames] over the frames: the N of "N of M". */
    val droppedFrames: Int,
    /** Intervals between consecutive frames in the range, sorted; idle gaps left out when asked. */
    val intervalsMs: DoubleArray,
    /** Intervals left out as idle gaps. */
    val idleGaps: Int,
  ) {
    /** Dropped frames as a share of frames recorded, 0..1; null without frames. */
    val droppedShare: Double? get() = if (frames == 0) null else droppedFrames.toDouble() / frames
    val p50Ms: Double? get() = FrameStats.percentile(intervalsMs, 50.0)
    val p90Ms: Double? get() = FrameStats.percentile(intervalsMs, 90.0)
    val p99Ms: Double? get() = FrameStats.percentile(intervalsMs, 99.0)
    val maxMs: Double? get() = intervalsMs.lastOrNull()
  }

  /**
   * Summarises frames `from until count`. Each frame carries its `VSYNC_TIMESTAMP`, its `INTENDED_VSYNC_TIMESTAMP`
   * ([intendedMs]; the vsync itself when not given), `TOTAL_DURATION`, deadline and its own refresh period. The app
   * always skips idle gaps; [skipIdleGaps] false keeps every interval (the fixtures' "allIntervals" view).
   */
  fun summarize(
    vsyncMs: DoubleArray,
    totalsMs: DoubleArray,
    deadlinesMs: DoubleArray,
    periodsMs: DoubleArray,
    skipIdleGaps: Boolean,
    from: Int = 0,
    count: Int = vsyncMs.size,
    intendedMs: DoubleArray = vsyncMs,
    /** A frame was asked for on every refresh (a scripted solo run): no interval is idle. */
    framesDue: Boolean = false,
  ): Summary {
    require(count <= vsyncMs.size && count <= totalsMs.size && count <= deadlinesMs.size && count <= periodsMs.size &&
      count <= intendedMs.size) { "one intended vsync, total, deadline and period per frame" }
    val start = from.coerceIn(0, count)
    var late = 0
    var dropped = 0
    var idle = 0
    var kept = 0
    val intervals = DoubleArray(maxOf(count - start - 1, 0))
    for (index in start until count) {
      if (isLate(totalsMs[index], deadlinesMs[index])) late++
      dropped += droppedFrames(totalsMs[index], deadlinesMs[index], periodsMs[index])
      if (index > start) {
        val interval = vsyncMs[index] - vsyncMs[index - 1]
        val idleGap = skipIdleGaps && classify(index, vsyncMs, intendedMs, totalsMs, deadlinesMs, periodsMs, framesDue) == IntervalKind.IDLE
        if (idleGap) idle++ else intervals[kept++] = interval
      }
    }
    val sorted = intervals.copyOf(kept).also { it.sort() }
    return Summary(frames = count - start, lateFrames = late, droppedFrames = dropped, intervalsMs = sorted, idleGaps = idle)
  }

  /** Several runs of one side pooled: frames, late and dropped frames summed, intervals merged (solo-run results). */
  fun pool(runs: List<Summary>): Summary {
    val intervals = DoubleArray(runs.sumOf { it.intervalsMs.size })
    var at = 0
    runs.forEach { run -> run.intervalsMs.copyInto(intervals, at); at += run.intervalsMs.size }
    intervals.sort()
    return Summary(
      frames = runs.sumOf { it.frames },
      lateFrames = runs.sumOf { it.lateFrames },
      droppedFrames = runs.sumOf { it.droppedFrames },
      intervalsMs = intervals,
      idleGaps = runs.sumOf { it.idleGaps },
    )
  }

  /** Index of the first frame with a timestamp after `afterMs` (the start of the last second of a readout); `count` if none. */
  fun firstAfter(vsyncMs: DoubleArray, afterMs: Double, count: Int = vsyncMs.size): Int {
    for (index in 0 until count) if (vsyncMs[index] > afterMs) return index
    return count
  }
}
