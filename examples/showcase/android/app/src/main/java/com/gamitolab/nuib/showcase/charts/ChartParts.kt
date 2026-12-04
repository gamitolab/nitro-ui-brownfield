package com.gamitolab.nuib.showcase.charts

import android.content.Context
import android.graphics.Paint
import android.graphics.Typeface
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.GridLayout
import android.widget.LinearLayout
import android.widget.TextView
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.color
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.instruments.RunConditions
import com.gamitolab.nuib.showcase.surfaces.ButtonStyle
import com.gamitolab.nuib.showcase.surfaces.TagLabel
import com.gamitolab.nuib.showcase.surfaces.Tone
import com.gamitolab.nuib.showcase.surfaces.add
import com.gamitolab.nuib.showcase.surfaces.addWrap
import com.gamitolab.nuib.showcase.surfaces.button
import com.gamitolab.nuib.showcase.surfaces.column
import com.gamitolab.nuib.showcase.surfaces.label
import com.gamitolab.nuib.showcase.surfaces.rounded
import com.gamitolab.nuib.showcase.surfaces.row
import com.google.android.material.progressindicator.LinearProgressIndicator

// The parts every chart sheet of the Charts tab shares: the head, the empty and measuring bodies
// (the design, the design), the caption (`P-chart-caption`) and a plain table.

/**
 * the design: the stamp when the result is not representative, the title, and "Show as table" / "Show as chart".
 * With the stamp, the title takes its own line under it (as on iOS); the title wraps and is never cut.
 */
internal class ChartHeadView(context: Context, key: String, onToggle: () -> Unit) : LinearLayout(context) {
  private val stamp = TagLabel(context, "Not representative", Tone.RISK).apply { contentDescription = "charts.$key.stamp" }
  private val title = context.label("", TypeStyle.HEADING).apply { contentDescription = "charts.$key.title" }
  private val toggle = context.button("Show as table", ButtonStyle.GHOST, "charts.$key.toggle") { onToggle() }
  private val top = LinearLayout(context).apply {
    orientation = HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
  }
  private var stamped: Boolean? = null

  init {
    orientation = VERTICAL
    addView(top, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
  }

  /** `table` true: the table is on screen, the toggle offers the chart. The toggle hides when there is nothing to show. */
  fun show(title: String, stamped: Boolean, table: Boolean, toggleEnabled: Boolean) {
    this.title.text = title
    if (this.stamped != stamped) arrange(stamped)
    toggle.text = if (table) "Show as chart" else "Show as table"
    toggle.isEnabled = toggleEnabled
    toggle.visibility = if (toggleEnabled) View.VISIBLE else View.INVISIBLE
  }

  /** Stamped: [stamp, space, toggle] then the title on its own line. Not stamped: [title, toggle] on one line. */
  private fun arrange(stamped: Boolean) {
    this.stamped = stamped
    top.removeAllViews()
    (title.parent as? ViewGroup)?.removeView(title)
    if (stamped) {
      top.addView(stamp, LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
      top.addView(View(context), LayoutParams(0, 0, 1f))
      top.addView(toggle, LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
      addView(title, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = context.dp(6f) })
    } else {
      top.addView(title, LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = context.dp(8f) })
      top.addView(toggle, LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
  }
}

/** As designed: one sentence on what records this, and the action that leads there. */
internal fun Context.emptyMeasure(text: String, action: String, description: String, run: () -> Unit): View = column(10f,
  label(text, TypeStyle.CALLOUT, R.color.nuib_muted),
).apply {
  addWrap(button(action, ButtonStyle.PRIMARY, description) { run() }, 10f)
  contentDescription = "$description.empty"
}

/** As designed: the heading, a progress bar, its label, what is recorded, and the steps of a cycle when given. */
internal class MeasuringView(context: Context, key: String) : LinearLayout(context) {
  private val heading = context.label("", TypeStyle.HEADING).apply { contentDescription = "charts.$key.measuring.heading" }
  private val progress = LinearProgressIndicator(context).apply {
    max = 1_000
    setIndicatorColor(context.color(R.color.nuib_host))
    trackColor = context.color(R.color.nuib_hairline)
  }
  private val progressLabel = context.label("", TypeStyle.CAPTION, R.color.nuib_muted).apply { typeface = Typeface.MONOSPACE }
  private val detail = context.label("", TypeStyle.CAPTION, R.color.nuib_muted)
  private val steps = context.row(6f)

  init {
    orientation = VERTICAL
    contentDescription = "charts.$key.measuring"
    add(heading, 0f)
    add(progress, 8f)
    add(progressLabel, 4f)
    addWrap(steps, 8f)
    add(detail, 8f)
  }

  fun show(heading: String, share: Double, label: String, detail: String, steps: List<String> = emptyList(), current: String? = null) {
    this.heading.text = heading
    this.heading.contentDescription = "charts.measuring.heading $heading"
    progress.setProgressCompat((share.coerceIn(0.0, 1.0) * 1_000).toInt(), false)
    progressLabel.text = label
    this.detail.text = detail
    this.steps.removeAllViews()
    this.steps.visibility = if (steps.isEmpty()) View.GONE else View.VISIBLE
    steps.forEach { step ->
      val on = step == current
      this.steps.add(TagLabel(context, step, if (on) Tone.HOST else Tone.MUTED, filled = on).apply {
        contentDescription = "charts.step.$step${if (on) " current" else ""}"
      }, 6f)
    }
  }
}

/** `P-chart-caption`: what it measures, the unit, the source and the sample, with "How this is measured". */
internal class ChartCaptionView(context: Context, key: String, onAbout: () -> Unit) : LinearLayout(context) {
  private val line = context.label("", TypeStyle.CAPTION).apply { contentDescription = "charts.$key.caption" }

  init {
    orientation = VERTICAL
    background = context.rounded(R.color.nuib_paper, R.color.nuib_hairline, 10f, 1f)
    setPadding(context.dp(12f), context.dp(10f), context.dp(12f), context.dp(6f))
    add(line, 0f)
    add(context.label("How this is measured", TypeStyle.CAPTION, R.color.nuib_host_deep).apply {
      paintFlags = paintFlags or Paint.UNDERLINE_TEXT_FLAG
      minHeight = context.dp(36f)
      gravity = Gravity.CENTER_VERTICAL
      contentDescription = "charts.$key.about"
      isClickable = true
      setOnClickListener { onAbout() }
    }, 2f)
  }

  fun show(measures: String, unit: String, source: String, sample: String) {
    line.text = "$measures · $unit · $source · $sample"
    line.contentDescription = "charts.caption ${line.text}"
  }
}

/** A sheet's plate: the tab, then its content; risk-toned when its result is not representative. */
internal fun Context.chartPlate(tab: String, content: View): LinearLayout = column(8f).apply {
  setPadding(dp(14f), dp(12f), dp(14f), dp(12f))
  addWrap(TagLabel(context, tab, Tone.MUTED, filled = false))
  add(content, 6f)
}

internal fun LinearLayout.tone(stamped: Boolean) {
  background = if (stamped) context.rounded(R.color.nuib_risk_fill, R.color.nuib_risk, 12f, 1.5f)
  else context.rounded(R.color.nuib_paper, R.color.nuib_hairline, 12f, 1f)
}

/**
 * A plain table: a header row, then rows; the first column muted, the others mono. Every row is described as
 * "<key>.row <cells>" so a device check can read it.
 */
internal fun Context.plainTable(key: String, header: List<String>, rows: List<List<String>>, firstWidthDp: Float = 96f): View {
  val grid = GridLayout(this).apply { columnCount = header.size; contentDescription = "$key.table" }
  fun cell(text: String, column: Int, head: Boolean): TextView = label(text, if (head) TypeStyle.MICRO else TypeStyle.CAPTION,
    if (head || column == 0) R.color.nuib_muted else R.color.nuib_ink).apply {
    if (column > 0 && !head) typeface = Typeface.MONOSPACE
    if (column > 0) gravity = Gravity.END
  }
  fun add(view: View, column: Int) {
    grid.addView(view, GridLayout.LayoutParams(GridLayout.spec(GridLayout.UNDEFINED), GridLayout.spec(column, if (column == 0) 0f else 1f)).apply {
      width = if (column == 0) dp(firstWidthDp) else 0
      setMargins(0, dp(4f), dp(6f), dp(4f))
    })
  }
  header.forEachIndexed { index, text -> add(cell(text, index, head = true), index) }
  rows.forEach { row ->
    row.forEachIndexed { index, text ->
      add(cell(text, index, head = false).apply { if (index == 0) contentDescription = "$key.row ${row.joinToString(" · ")}" }, index)
    }
  }
  return grid
}

/** The sample size of a set of conditions for a caption, and whether the set is stamped. */
internal val RunConditions.stamped: Boolean get() = !isRepresentative
