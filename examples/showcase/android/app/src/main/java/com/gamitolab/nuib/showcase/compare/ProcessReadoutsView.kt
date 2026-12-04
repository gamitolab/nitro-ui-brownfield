package com.gamitolab.nuib.showcase.compare

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.widget.GridLayout
import android.widget.LinearLayout
import android.widget.TextView
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.instruments.FrameDeadline
import com.gamitolab.nuib.showcase.instruments.FrameStats
import com.gamitolab.nuib.showcase.instruments.Format
import com.gamitolab.nuib.showcase.instruments.MemoryMath
import com.gamitolab.nuib.showcase.measure.ConditionsProbe
import com.gamitolab.nuib.showcase.measure.FrameRecorder
import com.gamitolab.nuib.showcase.measure.MemorySampler
import com.gamitolab.nuib.showcase.surfaces.add
import com.gamitolab.nuib.showcase.surfaces.addWrap
import com.gamitolab.nuib.showcase.surfaces.label
import com.gamitolab.nuib.showcase.surfaces.rounded
import com.gamitolab.nuib.showcase.surfaces.row
import java.util.concurrent.Executors

/**
 * The whole-process readouts of Compare: frame rate, frame interval and dropped frames over
 * the last second, and memory. Plain text refreshed at 2 Hz; memory (`totalPss`) sampled
 * at 1 Hz off the main thread (2.2). Frames come from [FrameRecorder] (rendered frames only); the statistics use the
 * pure [FrameDeadline] rule over the frames of the last 1,000 ms (see [lastSecond]). Sampling runs only while the strip
 * is visible: a hidden tab or a covered screen keeps its views attached.
 *
 * [Layout.STRIP] is the two-column strip under the lists (portrait) and the tablet panel; [Layout.GUTTER] is one narrow
 * column between the lists in landscape: smaller numbers, no scope line.
 */
class ProcessReadoutsView(context: Context, private val layout: Layout = Layout.STRIP) : LinearLayout(context) {
  enum class Layout { STRIP, GUTTER }

  private class Readout(val root: View, val value: TextView, val unit: TextView, val status: TextView)

  private val frames = FrameRecorder()
  private val main = Handler(Looper.getMainLooper())
  private var startedAtMs = 0L
  private var pssBytes: Long? = null
  private var ticks = 0
  private var running = false

  private val frameRate = readout("Frame rate", "fps", "whole process · last 1 s", "readout.frameRate")
  private val interval = readout("Frame interval", "ms", "whole process · last 1 s", "readout.frameInterval")
  private val dropped = readout("Dropped frames", "frames", "whole process · last 1 s", "readout.droppedFrames")
  private val memory = readout("Memory", "MB", "whole process", "readout.memory")

  private val tick = object : Runnable {
    override fun run() {
      if (ticks++ % 2 == 0) MEMORY_THREAD.execute {
        val bytes = MemorySampler.totalPssBytes()
        main.post { if (running) pssBytes = bytes }
      }
      refresh()
      main.postDelayed(this, 500)
    }
  }

  init {
    orientation = VERTICAL
    contentDescription = "compare.readouts"
    background = context.rounded(R.color.nuib_paper, R.color.nuib_hairline, 14f, 1f)
    if (layout == Layout.GUTTER) {
      setPadding(context.dp(6f), context.dp(6f), context.dp(6f), context.dp(6f))
      listOf(frameRate, interval, dropped, memory).forEach { add(it.root, 6f) }
      add(context.label("whole process", TypeStyle.MICRO, R.color.nuib_muted), 4f)
      add(context.label("at rest: this strip's 2 Hz redraw", TypeStyle.MICRO, R.color.nuib_muted).apply {
        contentDescription = "readout.atRestNote"
      }, 2f)
    } else {
      setPadding(context.dp(12f), context.dp(10f), context.dp(12f), context.dp(10f))
      val grid = GridLayout(context).apply { columnCount = 2 }
      listOf(frameRate, interval, dropped, memory).forEach {
        grid.addView(it.root, GridLayout.LayoutParams(GridLayout.spec(GridLayout.UNDEFINED), GridLayout.spec(GridLayout.UNDEFINED, 1f)).apply {
          width = 0
          setMargins(0, 0, context.dp(8f), context.dp(6f))
        })
      }
      add(grid, 0f)
      add(context.label("Both lists share one thread, so these are for the app, not for a side.", TypeStyle.CAPTION, R.color.nuib_muted), 2f)
      // FrameMetrics reports every frame of the window, this strip's own included: at rest those are the only frames.
      add(context.label("At rest, the frames counted are this strip's own redraw at 2 Hz.", TypeStyle.CAPTION, R.color.nuib_muted).apply {
        contentDescription = "readout.atRestNote"
      }, 2f)
    }
    refresh()
  }

  private fun readout(title: String, unit: String, scope: String, description: String): Readout {
    val gutter = layout == Layout.GUTTER
    val value = context.label("", if (gutter) TypeStyle.NUMBER_SMALL else TypeStyle.NUMBER)
    val unitLabel = context.label(unit, if (gutter) TypeStyle.MICRO else TypeStyle.CAPTION, R.color.nuib_muted)
    val status = context.label("", if (gutter) TypeStyle.MICRO else TypeStyle.CALLOUT, R.color.nuib_muted)
    val root = LinearLayout(context).apply {
      orientation = VERTICAL
      contentDescription = description
      addWrap(context.label(title, if (gutter) TypeStyle.MICRO else TypeStyle.CAPTION, R.color.nuib_muted))
      addWrap(context.row(4f, value, unitLabel, status).apply { gravity = android.view.Gravity.BOTTOM }, 0f)
      if (!gutter) addWrap(context.label(scope, TypeStyle.MICRO, R.color.nuib_muted), 0f)
    }
    return Readout(root, value, unitLabel, status)
  }

  override fun onVisibilityAggregated(isVisible: Boolean) {
    super.onVisibilityAggregated(isVisible)
    if (isVisible) start() else stop()
  }

  override fun onDetachedFromWindow() {
    stop()
    super.onDetachedFromWindow()
  }

  private fun start() {
    if (running || !isAttachedToWindow) return
    val activity = activity ?: return
    running = true
    startedAtMs = SystemClock.elapsedRealtime()
    frames.start(activity.window, ConditionsProbe.refreshRateHz(activity))
    main.post(tick)
  }

  private fun stop() {
    if (!running) return
    running = false
    main.removeCallbacks(tick)
    frames.stop()
    frames.reset()
    pssBytes = null
    ticks = 0
  }

  private val activity: Activity?
    get() {
      var current: Context? = context
      while (current is ContextWrapper) {
        if (current is Activity) return current
        current = current.baseContext
      }
      return null
    }

  private fun refresh() {
    val warming = !running || SystemClock.elapsedRealtime() - startedAtMs < 1_000
    val frames = frames.snapshot()
    val nowMs = System.nanoTime() / 1_000_000.0
    val lastSecond = lastSecond(frames, nowMs)

    val empty = if (warming) "Measuring" else "No data yet"
    when {
      warming -> show(frameRate, null, "Measuring")
      frames.count == 0 -> show(frameRate, null, "No data yet")
      else -> show(frameRate, FrameStats.frameRate(frames.vsyncMs, nowMs).toString(), null)
    }
    show(interval, lastSecond?.p50Ms?.let(Format::oneDecimal), empty)
    show(dropped, lastSecond?.droppedFrames?.toString(), empty)
    show(memory, pssBytes?.let { Format.oneDecimal(MemoryMath.megabytes(it.toDouble())) }, "Measuring")
  }

  /**
   * The frames of the last 1,000 ms (`VSYNC_TIMESTAMP` is on the `System.nanoTime` clock) through the Android rule
   * ([FrameDeadline]): dropped frames per frame from its deadline, the median over the intervals between them with idle
   * gaps left out. Null when no frame rendered in that second.
   */
  private fun lastSecond(frames: FrameRecorder.Frames, nowMs: Double): FrameDeadline.Summary? {
    val first = FrameDeadline.firstAfter(frames.vsyncMs, nowMs - 1_000)
    if (first >= frames.count) return null
    return FrameDeadline.summarize(frames.vsyncMs, frames.totalsMs, frames.deadlinesMs, frames.periodsMs, skipIdleGaps = true, from = first,
      intendedMs = frames.intendedMs)
  }

  /** A value with its unit, or the status line ("Measuring", "No data yet") in its place. */
  private fun show(readout: Readout, value: String?, status: String?) {
    val hasValue = value != null
    readout.value.text = value ?: ""
    readout.value.visibility = if (hasValue) View.VISIBLE else View.GONE
    readout.unit.visibility = if (hasValue) View.VISIBLE else View.GONE
    readout.status.visibility = if (hasValue) View.GONE else View.VISIBLE
    readout.status.text = status ?: ""
  }

  private companion object {
    /** One thread for the slow memory call. */
    val MEMORY_THREAD = Executors.newSingleThreadExecutor { runnable -> Thread(runnable, "showcase-memory").apply { isDaemon = true } }
  }
}
