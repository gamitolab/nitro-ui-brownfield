package com.gamitolab.nuib.showcase.compare

import android.content.Context
import android.view.Gravity
import android.view.View
import android.widget.GridLayout
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.color
import com.gamitolab.nuib.showcase.instruments.FrameDeadline
import com.gamitolab.nuib.showcase.instruments.Format
import com.gamitolab.nuib.showcase.surfaces.TagLabel
import com.gamitolab.nuib.showcase.surfaces.Tone
import com.gamitolab.nuib.showcase.surfaces.add
import com.gamitolab.nuib.showcase.surfaces.addWrap
import com.gamitolab.nuib.showcase.surfaces.column
import com.gamitolab.nuib.showcase.surfaces.label
import com.gamitolab.nuib.showcase.surfaces.rounded
import com.gamitolab.nuib.showcase.surfaces.row
import com.google.android.material.progressindicator.LinearProgressIndicator
import kotlin.math.roundToInt

// The views of a solo-run result, shared by the result screen and the tablet result panel.

/** "1,240": thousands with a comma, independent of the locale. */
internal fun thousands(value: Int): String = value.toString().reversed().chunked(3).joinToString(",").reversed()

/** As designed: p50, p90, p99, max and dropped frames per side, each with a bar (0 to 20 ms; dropped as a share). */
internal fun Context.percentileTable(native: FrameDeadline.Summary, react: FrameDeadline.Summary): View {
  val context = this
  val grid = GridLayout(context).apply { columnCount = 3; contentDescription = "solo.result.table" }
  fun cell(view: View, column: Int, weight: Float) {
    grid.addView(view, GridLayout.LayoutParams(GridLayout.spec(GridLayout.UNDEFINED), GridLayout.spec(column, weight)).apply {
      width = if (weight > 0) 0 else context.dp(62f)
      setMargins(0, context.dp(6f), context.dp(8f), context.dp(6f))
      setGravity(Gravity.CENTER_VERTICAL)
    })
  }
  cell(View(context), 0, 0f)
  cell(context.column(0f).apply { addWrap(TagLabel(context, "native list", Tone.HOST)) }, 1, 1f)
  cell(context.column(0f).apply { addWrap(TagLabel(context, "Nitro UI list", Tone.REACT)) }, 2, 1f)
  fun value(text: String, unit: String, share: Double, react: Boolean, description: String): View = context.column(4f,
    context.row(4f, context.label(text, TypeStyle.NUMBER_SMALL), context.label(unit, TypeStyle.CAPTION, R.color.nuib_muted)),
    LinearProgressIndicator(context).apply {
      max = 1_000
      setIndicatorColor(context.color(if (react) R.color.nuib_react else R.color.nuib_host))
      trackColor = context.color(R.color.nuib_hairline)
      setProgressCompat((share.coerceIn(0.0, 1.0) * 1_000).roundToInt(), false)
    }).apply { contentDescription = "$description $text $unit" }
  val rows = listOf<Triple<String, (FrameDeadline.Summary) -> Double?, String>>(
    Triple("p50", { it.p50Ms }, "p50"), Triple("p90", { it.p90Ms }, "p90"), Triple("p99", { it.p99Ms }, "p99"), Triple("max", { it.maxMs }, "max"),
  )
  rows.forEach { (label, pick, key) ->
    cell(context.label(label, TypeStyle.CAPTION, R.color.nuib_muted).apply { typeface = android.graphics.Typeface.MONOSPACE }, 0, 0f)
    listOf(native to false, react to true).forEachIndexed { index, (summary, isReact) ->
      val ms = pick(summary)
      cell(value(ms?.let(Format::oneDecimal) ?: "–", "ms", (ms ?: 0.0) / 20.0, isReact, "solo.result.${if (isReact) "react" else "native"}.$key"), index + 1, 1f)
    }
  }
  cell(context.label("Dropped frames", TypeStyle.CAPTION, R.color.nuib_muted), 0, 0f)
  listOf(native to false, react to true).forEachIndexed { index, (summary, isReact) ->
    cell(value(thousands(summary.droppedFrames), "of ${thousands(summary.frames)}", summary.droppedShare ?: 0.0, isReact,
      "solo.result.${if (isReact) "react" else "native"}.dropped"), index + 1, 1f)
  }
  return context.column(6f, grid,
    context.label("Bars: 0 to 20 ms for the intervals; dropped frames as a share of the frames recorded on that side.", TypeStyle.CAPTION, R.color.nuib_muted))
}

/** `P-chart-caption`: what it measures, the unit, the source and the sample. */
internal fun Context.soloChartCaption(nativeFrames: Int, reactFrames: Int, runsPerSide: Int, usesDeadline: Boolean): View {
  val context = this
  val frames = if (nativeFrames == reactFrames) thousands(nativeFrames) else "${thousands(nativeFrames)} native, ${thousands(reactFrames)} Nitro UI"
  val lines = listOf(
    "Measures" to "Frame interval",
    "Unit" to "ms",
    "Source" to "FrameMetrics VSYNC_TIMESTAMP",
    "Sample" to "n = $frames frames per side · $runsPerSide runs per side",
    "Dropped" to if (usesDeadline) "late when TOTAL_DURATION > DEADLINE" else "late when TOTAL_DURATION > the frame's refresh period (below API 31, no DEADLINE)",
  )
  return context.column(2f).apply {
    background = context.rounded(R.color.nuib_paper, R.color.nuib_hairline, 10f, 1f)
    setPadding(context.dp(12f), context.dp(10f), context.dp(12f), context.dp(10f))
    contentDescription = "solo.result.caption"
    lines.forEach { (name, value) ->
      add(context.row(8f,
        context.label(name, TypeStyle.CAPTION, R.color.nuib_muted).apply { minWidth = context.dp(72f) },
        context.label(value, TypeStyle.CAPTION).apply { typeface = android.graphics.Typeface.MONOSPACE }), 2f)
    }
  }
}
