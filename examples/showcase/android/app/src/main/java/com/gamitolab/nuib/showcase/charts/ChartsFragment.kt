package com.gamitolab.nuib.showcase.charts

import android.content.Context
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.os.bundleOf
import androidx.fragment.app.Fragment
import com.gamitolab.nuib.showcase.AboutNumbersFragment
import com.gamitolab.nuib.showcase.BarActionScreen
import com.gamitolab.nuib.showcase.Destination
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.RotatableScreen
import com.gamitolab.nuib.showcase.TitledScreen
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.color
import com.gamitolab.nuib.showcase.compare.SoloRunFragment
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.measure.ConditionsProbe
import com.gamitolab.nuib.showcase.measure.ConditionsView
import com.gamitolab.nuib.showcase.stack
import com.gamitolab.nuib.showcase.style
import com.gamitolab.nuib.showcase.surfaces.ButtonStyle
import com.gamitolab.nuib.showcase.surfaces.add
import com.gamitolab.nuib.showcase.surfaces.button
import com.gamitolab.nuib.showcase.surfaces.column

/**
 * The Charts tab: the chart switch and one chart sheet at a time, each with its head, chart or
 * table, caption and conditions. "Video layout" in the top app bar opens the video layout ([ChartsWideFragment]). The chart and
 * the table mode survive a rotation (the Activity is made again).
 */
class ChartsFragment : Fragment(), TitledScreen, BarActionScreen, RotatableScreen {
  enum class Chart(val title: String, val key: String) {
    FRAME("Frame interval", "frame"), MEMORY("Memory", "memory"), FIRST_FRAME("First frame", "firstFrame")
  }

  override val screenTitle: String get() = Destination.CHARTS.title

  private var chart = Chart.FRAME
  private val tableModes = mutableMapOf<Chart, Boolean>()
  private var holder: FrameLayout? = null
  private var switch: LinearLayout? = null
  private var sheet: ChartSheet? = null
  private var videoAction: View? = null

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    val saved = savedInstanceState ?: arguments
    saved?.getString(KEY_CHART)?.let { name -> Chart.entries.firstOrNull { it.name == name }?.let { chart = it } }
    savedInstanceState?.getStringArray(KEY_TABLES)?.forEach { name -> Chart.entries.firstOrNull { it.name == name }?.let { tableModes[it] = true } }
    val switch = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      contentDescription = "charts.switch"
    }
    val holder = FrameLayout(context)
    this.switch = switch
    this.holder = holder
    val content = context.column(8f, switch, holder).apply {
      setPadding(context.dp(16f), context.dp(4f), context.dp(16f), context.dp(24f))
    }
    show(chart)
    return ScrollView(context).apply {
      setBackgroundColor(context.color(R.color.nuib_page))
      contentDescription = "screen.charts"
      addView(content, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    sheet?.let { tableModes[chart] = it.table }
    outState.putString(KEY_CHART, chart.name)
    outState.putStringArray(KEY_TABLES, tableModes.filterValues { it }.keys.map { it.name }.toTypedArray())
  }

  override fun onDestroyView() {
    sheet = null
    holder = null
    switch = null
    super.onDestroyView()
  }

  override fun barAction(context: Context): View =
    videoAction ?: context.button("Video layout", ButtonStyle.GHOST, "charts.videoLayout") {
      stack?.push(ChartsWideFragment())
    }.also { videoAction = it }

  private fun show(chart: Chart) {
    sheet?.let { tableModes[this.chart] = it.table }
    this.chart = chart
    val context = requireContext()
    renderSwitch(context)
    val sheet = makeSheet(context, chart, wide = false, showConditions = true)
    sheet.table = tableModes[chart] == true
    holder?.removeAllViews()
    holder?.addView(sheet, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    this.sheet = sheet
  }

  /** Android form: three joined outlined segments, the current one filled with a check. */
  private fun renderSwitch(context: Context) {
    val switch = switch ?: return
    switch.removeAllViews()
    Chart.entries.forEachIndexed { index, item ->
      val on = item == chart
      val radius = context.dp(999f).toFloat()
      val radii = when (index) {
        0 -> floatArrayOf(radius, radius, 0f, 0f, 0f, 0f, radius, radius)
        Chart.entries.size - 1 -> floatArrayOf(0f, 0f, radius, radius, radius, radius, 0f, 0f)
        else -> FloatArray(8)
      }
      val segment = TextView(context).apply {
        text = if (on) "✓ ${item.title}" else item.title
        style(TypeStyle.CAPTION, R.color.nuib_ink)
        gravity = Gravity.CENTER
        setSingleLine()
        background = GradientDrawable().apply {
          cornerRadii = radii
          setColor(context.color(if (on) R.color.nuib_host_fill else R.color.nuib_paper))
          setStroke(context.dp(1f), context.color(if (on) R.color.nuib_host_deep else R.color.nuib_line))
        }
        contentDescription = "charts.switch.${item.key}${if (on) " selected" else ""}"
        isSelected = on
        isClickable = true
        setOnClickListener { if (item != chart) show(item) }
      }
      switch.addView(segment, LinearLayout.LayoutParams(0, context.dp(44f), 1f).apply { if (index > 0) marginStart = -context.dp(1f) })
    }
  }

  private fun makeSheet(context: Context, chart: Chart, wide: Boolean, showConditions: Boolean): ChartSheet =
    makeChartSheet(context, chart, wide, showConditions, about = { stack?.push(AboutNumbersFragment()) }, solo = { stack?.push(SoloRunFragment()) })

  companion object {
    private const val KEY_CHART = "chart"
    private const val KEY_TABLES = "tables"

    /** The Charts screen opened on one chart (from a solo-run result or the lifecycle inspector). */
    fun newInstance(chart: Chart) = ChartsFragment().apply { arguments = bundleOf(KEY_CHART to chart.name) }
  }
}

internal fun makeChartSheet(context: Context, chart: ChartsFragment.Chart, wide: Boolean, showConditions: Boolean, about: () -> Unit, solo: () -> Unit): ChartSheet {
  val sheet = when (chart) {
    ChartsFragment.Chart.FRAME -> FrameIntervalSheet(context, wide, showConditions, solo)
    ChartsFragment.Chart.MEMORY -> MemorySheet(context, wide, showConditions)
    ChartsFragment.Chart.FIRST_FRAME -> FirstFrameSheet(context, wide, showConditions)
  }
  sheet.onAbout = about
  return sheet
}

/**
 * The charts on one screen for a launch video ("Video layout"), built from the available width: at least
 * [WIDE_DP] dp wide (a tablet in landscape) the frame interval sheet runs across the top with its table at the side and
 * memory and show to first frame sit in two columns below; narrower, the same three sheets are stacked. One conditions
 * strip serves the screen.
 */
class ChartsWideFragment : Fragment(), TitledScreen, RotatableScreen {
  override val screenTitle: String get() = "Charts"

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    val wide = resources.configuration.screenWidthDp >= WIDE_DP
    fun sheet(chart: ChartsFragment.Chart) = makeChartSheet(context, chart, wide, showConditions = false,
      about = { stack?.push(AboutNumbersFragment()) }, solo = { stack?.push(SoloRunFragment()) })
    val conditions = ConditionsView(context, detail = false).apply { show(ConditionsProbe.current(requireActivity())) }
    val frame = sheet(ChartsFragment.Chart.FRAME)
    val memory = sheet(ChartsFragment.Chart.MEMORY)
    val firstFrame = sheet(ChartsFragment.Chart.FIRST_FRAME)
    val content = context.column(12f, conditions, frame).apply {
      val side = context.dp(if (wide) 24f else 16f)
      setPadding(side, context.dp(8f), side, context.dp(24f))
      contentDescription = if (wide) "charts.video.wide" else "charts.video.stacked"
    }
    if (wide) {
      val row = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
      row.addView(memory, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
      row.addView(firstFrame, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = context.dp(24f) })
      content.add(row, 12f)
    } else {
      content.add(memory, 12f)
      content.add(firstFrame, 12f)
    }
    return ScrollView(context).apply {
      setBackgroundColor(context.color(R.color.nuib_page))
      contentDescription = "screen.chartsVideo"
      addView(content, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
  }

  companion object {
    /** The available width, in dp, from which the wide arrangement of the video layout and of Compare is used. */
    const val WIDE_DP = 1_000
  }
}
