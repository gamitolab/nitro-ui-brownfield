package com.gamitolab.nuib.showcase.measure

import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.view.Display
import android.view.FrameMetrics
import android.view.Window
import com.gamitolab.nuib.showcase.instruments.FrameDeadline
import com.gamitolab.nuib.showcase.instruments.FrameStats

/**
 * Frames of one window (the Android rule in [FrameDeadline]): `Window.addOnFrameMetricsAvailableListener`
 * on a background handler thread. Each frame writes, into preallocated ring buffers:
 * - `VSYNC_TIMESTAMP` and `INTENDED_VSYNC_TIMESTAMP`;
 * - `TOTAL_DURATION`;
 * - its refresh period: `1 / Display.getRefreshRate()` read when that frame's metrics arrive, so a change of refresh
 *   rate mid-run is followed frame by frame (FrameMetrics has no field that is the refresh period: `DEADLINE` is the
 *   time the system allotted the app, which can be shorter);
 * - its deadline: `DEADLINE` from API 31; below that the frame's own period (see [usesDeadlineMetric]).
 * Nothing is formatted or logged while it records. The values are read inside the callback, the only place the
 * `FrameMetrics` object is valid.
 */
class FrameRecorder(private val capacity: Int = 14_400) {
  /** Oldest first, all in ms; the timestamps are on the `System.nanoTime` clock. */
  class Frames(
    val vsyncMs: DoubleArray,
    val totalsMs: DoubleArray,
    val deadlinesMs: DoubleArray,
    val periodsMs: DoubleArray,
    val intendedMs: DoubleArray,
  ) {
    val count: Int get() = vsyncMs.size
  }

  private val lock = Any()
  private val vsyncMs = DoubleArray(capacity)
  private val intendedMs = DoubleArray(capacity)
  private val totalsMs = DoubleArray(capacity)
  private val deadlinesMs = DoubleArray(capacity)
  private val periodsMs = DoubleArray(capacity)
  private var next = 0
  private var count = 0
  private var thread: HandlerThread? = null
  private var window: Window? = null
  @Volatile private var display: Display? = null
  /** The rate given at start, used only when the display cannot be read. */
  @Volatile private var startRateHz = 60f

  private val listener = Window.OnFrameMetricsAvailableListener { _, metrics, _ ->
    val vsync = metrics.getMetric(FrameMetrics.VSYNC_TIMESTAMP).toDouble()
    val intended = metrics.getMetric(FrameMetrics.INTENDED_VSYNC_TIMESTAMP).toDouble()
    val total = metrics.getMetric(FrameMetrics.TOTAL_DURATION).toDouble()
    val rate = display?.refreshRate?.takeIf { it > 0 } ?: startRateHz
    val period = 1_000_000_000.0 / rate
    val deadline = if (usesDeadlineMetric) metrics.getMetric(FrameMetrics.DEADLINE).toDouble() else period
    synchronized(lock) {
      vsyncMs[next] = vsync / 1_000_000
      intendedMs[next] = (if (intended > 0) intended else vsync) / 1_000_000
      totalsMs[next] = total / 1_000_000
      deadlinesMs[next] = deadline / 1_000_000
      periodsMs[next] = period / 1_000_000
      next = (next + 1) % capacity
      count = minOf(count + 1, capacity)
    }
  }

  val isRunning: Boolean
    get() = window != null

  /** Starts on the main thread; `refreshRateHz` is used only when the display cannot be read for a frame. */
  fun start(window: Window, refreshRateHz: Float) {
    if (this.window != null) return
    if (refreshRateHz > 0) startRateHz = refreshRateHz
    display = window.decorView.display ?: @Suppress("DEPRECATION") window.windowManager.defaultDisplay
    val thread = HandlerThread("showcase-frame-metrics").also { it.start() }
    window.addOnFrameMetricsAvailableListener(listener, Handler(thread.looper))
    this.thread = thread
    this.window = window
  }

  fun stop() {
    window?.removeOnFrameMetricsAvailableListener(listener)
    window = null
    thread?.quitSafely()
    thread = null
  }

  fun reset() {
    synchronized(lock) {
      next = 0
      count = 0
    }
  }

  /** The recorded frames, oldest first. */
  fun snapshot(): Frames = synchronized(lock) {
    val start = if (count < capacity) 0 else next
    Frames(
      vsyncMs = DoubleArray(count) { vsyncMs[(start + it) % capacity] },
      totalsMs = DoubleArray(count) { totalsMs[(start + it) % capacity] },
      deadlinesMs = DoubleArray(count) { deadlinesMs[(start + it) % capacity] },
      periodsMs = DoubleArray(count) { periodsMs[(start + it) % capacity] },
      intendedMs = DoubleArray(count) { intendedMs[(start + it) % capacity] },
    )
  }

  /** Frames in the last 1,000 ms. */
  fun frameRate(): Int = FrameStats.frameRate(snapshot().vsyncMs, System.nanoTime() / 1_000_000.0)

  companion object {
    /** `FrameMetrics.DEADLINE` exists from API 31; below that each frame's deadline is its own period. */
    val usesDeadlineMetric: Boolean
      get() = Build.VERSION.SDK_INT >= 31
  }
}
