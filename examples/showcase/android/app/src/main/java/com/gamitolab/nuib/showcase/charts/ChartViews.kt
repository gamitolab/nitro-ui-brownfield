package com.gamitolab.nuib.showcase.charts

import android.content.Context
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.util.TypedValue
import android.view.View
import androidx.core.graphics.ColorUtils
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.color
import com.gamitolab.nuib.showcase.instruments.ChartAxis
import com.gamitolab.nuib.showcase.instruments.Format
import com.gamitolab.nuib.showcase.instruments.FrameSeries
import com.gamitolab.nuib.showcase.instruments.ShowTime
import kotlin.math.abs
import kotlin.math.roundToInt

// The three charts of the Charts tab, drawn on a Canvas with the Nuib tokens (no chart library). Each view only draws what it is
// given; the numbers come from the stores through the pure maths of the instruments module (ChartAxis, FrameSeries,
// ShowTime.Breakdown). One y axis per chart, no smoothing, no area fill, 2 dp lines, markers of 8 dp.

/** Paints and sizes shared by the charts. */
internal abstract class ChartView(context: Context) : View(context) {
  protected val density = resources.displayMetrics.density
  protected fun dp(value: Float) = value * density
  protected fun sp(value: Float) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, value, resources.displayMetrics)

  protected val grid = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = context.color(R.color.nuib_hairline); strokeWidth = dp(1f) }
  protected val axisText = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = context.color(R.color.nuib_muted)
    textSize = sp(11f)
    typeface = Typeface.MONOSPACE
  }
  protected val noteText = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = context.color(R.color.nuib_muted)
    textSize = sp(11f)
    typeface = Typeface.SANS_SERIF
  }
  protected val rule = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = context.color(R.color.nuib_muted)
    style = Paint.Style.STROKE
    strokeWidth = dp(1.5f)
    pathEffect = DashPathEffect(floatArrayOf(dp(4f), dp(4f)), 0f)
  }

  protected fun line(colorRes: Int) = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = context.color(colorRes)
    style = Paint.Style.STROKE
    strokeWidth = dp(2f)
    strokeJoin = Paint.Join.ROUND
    strokeCap = Paint.Cap.ROUND
  }

  protected fun fill(color: Int) = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color; style = Paint.Style.FILL }

  protected fun label(colorRes: Int, sizeSp: Float = 12f, bold: Boolean = false) = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = context.color(colorRes)
    textSize = sp(sizeSp)
    typeface = Typeface.create(Typeface.SANS_SERIF, if (bold) Typeface.BOLD else Typeface.NORMAL)
  }

  /** A marker: a filled circle of 8 dp with a 1.5 dp ring in the sheet colour. */
  protected fun marker(canvas: Canvas, x: Float, y: Float, paint: Paint) {
    canvas.drawCircle(x, y, dp(4f), paint)
    canvas.drawCircle(x, y, dp(4f), Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = dp(1.5f)
      color = context.color(R.color.nuib_paper)
    })
  }
}

/** The tick text: whole numbers without a decimal, others with one. */
internal fun tickText(value: Double): String =
  if (abs(value - value.roundToInt()) < 1e-6) value.roundToInt().toString() else Format.oneDecimal(value)

/**
 * Frame interval over one run, time on x (s), interval on y (ms) from 0, a
 * dashed rule at the refresh period, the native list in host blue, the Nitro UI list in react amber with dot markers,
 * and a direct label at each line end. The line breaks only at idle intervals (no frame was due); late ones are drawn.
 */
internal class IntervalChartView(context: Context) : ChartView(context) {
  private var native: FrameSeries.Line? = null
  private var react: FrameSeries.Line? = null
  private var periodMs: Double? = null
  private var lengthS = 10.0

  private val nativeLine = line(R.color.nuib_host)
  private val reactLine = line(R.color.nuib_react)
  private val reactDot = fill(context.color(R.color.nuib_react))
  private val nativeLabel = label(R.color.nuib_host_deep, 12f, bold = true)
  private val reactLabel = label(R.color.nuib_react_deep, 12f, bold = true)

  /** Nothing to draw: the frame with its axes only (no data, measuring). */
  fun clear(lengthS: Double = 10.0) = show(null, null, null, lengthS)

  fun show(native: FrameSeries.Line?, react: FrameSeries.Line?, periodMs: Double?, lengthS: Double) {
    this.native = native
    this.react = react
    this.periodMs = periodMs
    this.lengthS = lengthS
    invalidate()
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val left = dp(34f)
    val right = width - dp(78f)
    // The refresh period's label sits above the plot (left-aligned, with a short dashed key), never over the lines.
    val top = if (periodMs != null) dp(30f) else dp(18f)
    val bottom = height - dp(22f)
    if (right <= left || bottom <= top) return
    val maxInterval = listOfNotNull(native, react).flatMap { it.points }.maxOfOrNull { it.intervalMs } ?: 0.0
    val yAxis = ChartAxis.nice(0.0, maxOf(maxInterval, periodMs ?: 0.0, 1.0), 5)
    val maxTime = listOfNotNull(native, react).flatMap { it.points }.maxOfOrNull { it.timeS } ?: 0.0
    val xAxis = ChartAxis.nice(0.0, maxOf(lengthS, maxTime), 6)
    fun x(seconds: Double) = (left + xAxis.fraction(seconds) * (right - left)).toFloat()
    fun y(ms: Double) = (bottom - yAxis.fraction(ms) * (bottom - top)).toFloat()

    yAxis.ticks.forEach { tick ->
      canvas.drawLine(left, y(tick), right, y(tick), grid)
      axisText.textAlign = Paint.Align.RIGHT
      canvas.drawText(tickText(tick), left - dp(6f), y(tick) + dp(4f), axisText)
    }
    axisText.textAlign = Paint.Align.LEFT
    canvas.drawText("ms", 0f, dp(10f), axisText)
    axisText.textAlign = Paint.Align.CENTER
    xAxis.ticks.forEach { tick -> canvas.drawText("${tickText(tick)} s", x(tick), height - dp(4f), axisText) }

    periodMs?.let { period ->
      canvas.drawLine(left, y(period), right, y(period), rule)
      val hz = if (period > 0) 1_000 / period else 0.0
      noteText.textAlign = Paint.Align.LEFT
      val keyY = dp(10f) - dp(4f)
      canvas.drawLine(left, keyY, left + dp(16f), keyY, rule)
      canvas.drawText("refresh period ${Format.oneDecimal(period)} ms (${hz.roundToInt()} Hz)", left + dp(22f), dp(10f), noteText)
    }

    val ends = mutableListOf<Pair<Float, Paint>>()
    fun draw(line: FrameSeries.Line?, paint: Paint, dots: Boolean, name: String, namePaint: Paint) {
      val points = line?.points ?: return
      if (points.isEmpty()) return
      line.segments.forEach { segment ->
        val path = Path()
        segment.forEachIndexed { index, point ->
          if (index == 0) path.moveTo(x(point.timeS), y(point.intervalMs)) else path.lineTo(x(point.timeS), y(point.intervalMs))
        }
        if (segment.size == 1) canvas.drawPoint(x(segment[0].timeS), y(segment[0].intervalMs), paint) else canvas.drawPath(path, paint)
      }
      if (dots) {
        val every = maxOf(1, points.size / 10)
        points.forEachIndexed { index, point -> if (index % every == 0) marker(canvas, x(point.timeS), y(point.intervalMs), reactDot) }
      }
      val last = points.last()
      var labelY = y(last.intervalMs) + dp(4f)
      ends.forEach { (taken, _) -> if (abs(taken - labelY) < dp(14f)) labelY = taken + dp(14f) }
      ends += labelY to namePaint
      namePaint.textAlign = Paint.Align.LEFT
      canvas.drawText(name, x(last.timeS) + dp(6f), labelY, namePaint)
    }
    draw(native, nativeLine, dots = false, "Native list", nativeLabel)
    draw(react, reactLine, dots = true, "Nitro UI list", reactLabel)
  }
}

/**
 * The footprint after each cycle, library green, a marker per cycle, y from the baseline
 * footprint (not from 0, and the axis says so), a dashed reference at the baseline sampled before cycle 1.
 */
internal class CycleChartView(context: Context) : ChartView(context) {
  private var baselineMB: Double? = null
  private var valuesMB: List<Double> = emptyList()
  private val green = line(R.color.nuib_lib)
  private val greenDot = fill(context.color(R.color.nuib_lib))

  fun show(baselineMB: Double?, valuesMB: List<Double>) {
    this.baselineMB = baselineMB
    this.valuesMB = valuesMB
    invalidate()
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val left = dp(40f)
    val right = width - dp(12f)
    val top = dp(22f)
    val bottom = height - dp(22f)
    if (right <= left || bottom <= top) return
    val all = valuesMB + listOfNotNull(baselineMB)
    val yAxis = if (all.isEmpty()) ChartAxis.nice(0.0, 1.0, 5) else ChartAxis.nice(all.min(), all.max(), 5)
    val cycles = maxOf(valuesMB.size, 20)
    fun x(cycle: Int) = left + (cycle - 1).toFloat() / (cycles - 1) * (right - left)
    fun y(mb: Double) = (bottom - yAxis.fraction(mb) * (bottom - top)).toFloat()

    yAxis.ticks.forEach { tick ->
      canvas.drawLine(left, y(tick), right, y(tick), grid)
      axisText.textAlign = Paint.Align.RIGHT
      canvas.drawText(tickText(tick), left - dp(6f), y(tick) + dp(4f), axisText)
    }
    axisText.textAlign = Paint.Align.LEFT
    canvas.drawText("MB, from ${tickText(yAxis.lower)} (not from 0)", 0f, dp(10f), axisText)
    axisText.textAlign = Paint.Align.CENTER
    listOf(1, 5, 10, 15, 20).filter { it <= cycles }.forEach { canvas.drawText(it.toString(), x(it), height - dp(4f), axisText) }

    baselineMB?.let { base ->
      canvas.drawLine(left, y(base), right, y(base), rule)
      noteText.textAlign = Paint.Align.RIGHT
      canvas.drawText("before cycle 1 · ${Format.oneDecimal(base)} MB", right, y(base) + dp(14f), noteText)
    }
    if (valuesMB.isEmpty()) return
    val path = Path()
    valuesMB.forEachIndexed { index, mb -> if (index == 0) path.moveTo(x(1), y(mb)) else path.lineTo(x(index + 1), y(mb)) }
    canvas.drawPath(path, green)
    valuesMB.forEachIndexed { index, mb -> marker(canvas, x(index + 1), y(mb), greenDot) }
  }
}

/** The colour of a bar segment: the runtime purple ramp, light to dark in boot order; "other" is neutral. */
internal fun segmentColor(context: Context, segment: ShowTime.Segment): Int {
  val purple = context.color(R.color.nuib_rt)
  val paper = context.color(R.color.nuib_paper)
  fun ramp(share: Float) = ColorUtils.blendARGB(paper, purple, share)
  return when (segment) {
    ShowTime.Segment.CREATE_HERMES -> ramp(0.35f)
    ShowTime.Segment.PREPARE_BYTECODE -> ramp(0.5f)
    ShowTime.Segment.EVALUATE -> ramp(0.68f)
    ShowTime.Segment.MOUNT -> ramp(0.85f)
    ShowTime.Segment.OTHER -> context.color(R.color.nuib_hairline_soft)
    ShowTime.Segment.WAIT_FOR_FRAME -> context.color(R.color.nuib_rt_deep)
  }
}

/**
 * Two horizontal stacked bars, cold and warm, on one ms axis from 0. Each segment is a stage
 * median in boot order; one dot per sample total sits on a strip above its bar; the median total is written at the
 * bar's end. A bar without enough samples is a dashed empty track with a line saying what is missing.
 */
internal class StageBarsView(context: Context) : ChartView(context) {
  class Bar(val name: String, val breakdown: ShowTime.Breakdown?, val totals: List<Double>, val pending: String?)

  private var bars: List<Bar> = emptyList()
  private val name = label(R.color.nuib_ink, 13f, bold = true)
  private val totalText = label(R.color.nuib_ink, 12f)
  private val dot = fill(context.color(R.color.nuib_rt_deep))
  private val track = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = dp(1.5f)
    color = context.color(R.color.nuib_line)
    pathEffect = DashPathEffect(floatArrayOf(dp(6f), dp(4f)), 0f)
  }

  fun show(bars: List<Bar>) {
    this.bars = bars
    invalidate()
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val left = dp(48f)
    val right = width - dp(70f)
    if (right <= left || bars.isEmpty()) return
    val longest = bars.maxOfOrNull { bar -> maxOf(bar.breakdown?.stackedMs ?: 0.0, bar.totals.maxOrNull() ?: 0.0) } ?: 0.0
    val axis = ChartAxis.nice(0.0, maxOf(longest, 1.0), 6)
    fun x(ms: Double) = (left + axis.fraction(ms) * (right - left)).toFloat()
    val rowHeight = (height - dp(22f)) / bars.size
    axis.ticks.forEach { tick ->
      canvas.drawLine(x(tick), 0f, x(tick), height - dp(20f), grid)
      axisText.textAlign = Paint.Align.CENTER
      canvas.drawText(tickText(tick), x(tick), height - dp(4f), axisText)
    }
    axisText.textAlign = Paint.Align.RIGHT
    canvas.drawText("ms", width.toFloat(), height - dp(4f), axisText)
    bars.forEachIndexed { index, bar ->
      val rowTop = index * rowHeight
      val barTop = rowTop + dp(18f)
      val barBottom = barTop + dp(22f)
      name.textAlign = Paint.Align.LEFT
      canvas.drawText(bar.name, 0f, (barTop + barBottom) / 2 + dp(5f), name)
      val breakdown = bar.breakdown
      if (breakdown == null || bar.pending != null) {
        canvas.drawRoundRect(RectF(left, barTop, right, barBottom), dp(4f), dp(4f), track)
        noteText.textAlign = Paint.Align.LEFT
        canvas.drawText(bar.pending ?: "", left + dp(8f), (barTop + barBottom) / 2 + dp(4f), noteText)
        return@forEachIndexed
      }
      bar.totals.forEach { canvas.drawCircle(x(it), barTop - dp(7f), dp(3f), dot) }
      var at = 0.0
      breakdown.segments.forEach { part ->
        val from = x(at)
        at += part.medianMs
        val to = x(at)
        if (to - from > dp(2f)) {
          canvas.drawRect(from, barTop, to - dp(2f), barBottom, fill(segmentColor(context, part.segment)))
        } else if (to > from) {
          canvas.drawRect(from, barTop, to, barBottom, fill(segmentColor(context, part.segment)))
        }
      }
      breakdown.totalMedianMs?.let {
        totalText.textAlign = Paint.Align.LEFT
        canvas.drawText("${Format.oneDecimal(it)} ms", x(at) + dp(6f), (barTop + barBottom) / 2 + dp(4f), totalText)
      }
    }
  }
}
