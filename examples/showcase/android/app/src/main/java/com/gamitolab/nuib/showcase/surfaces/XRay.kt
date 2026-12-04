package com.gamitolab.nuib.showcase.surfaces

import android.content.Context
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.util.TypedValue
import android.view.View
import android.widget.LinearLayout
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.color
import com.gamitolab.nuib.showcase.dp

/**
 * X-ray: outlines who owns each region of a screen. Native regions get a dashed host-blue outline 4 dp outside them
 * and a "native" tag; React surfaces a solid amber outline and their surface's name. The overlay does not take
 * touches. Regions are given by the screen; call [invalidate] when they move (for example on scroll).
 */
class XRayOverlay(context: Context) : View(context) {
  sealed interface Owner {
    data object Native : Owner
    data class React(val name: String) : Owner
  }

  private var regions: List<Pair<View, Owner>> = emptyList()
  private val outline = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = context.dp(1.5f).toFloat() }
  private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
  private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    typeface = Typeface.MONOSPACE
    textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 11f, resources.displayMetrics)
  }
  private val dash = DashPathEffect(floatArrayOf(context.dp(6f).toFloat(), context.dp(4f).toFloat()), 0f)
  private val here = IntArray(2)
  private val there = IntArray(2)

  init {
    isClickable = false
    isFocusable = false
    contentDescription = "xray"
  }

  fun show(regions: List<Pair<View, Owner>>) {
    this.regions = regions
    invalidate()
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    getLocationInWindow(here)
    val pad = context.dp(4f).toFloat()
    val radius = context.dp(14f).toFloat()
    for ((view, owner) in regions) {
      if (!view.isShown || !view.isAttachedToWindow) continue
      view.getLocationInWindow(there)
      val left = (there[0] - here[0]).toFloat()
      val top = (there[1] - here[1]).toFloat()
      val rect = RectF(left - pad, top - pad, left + view.width + pad, top + view.height + pad)
      val (stroke, tagFill, tagInk, name) = when (owner) {
        Owner.Native -> Quad(R.color.nuib_host, R.color.nuib_host_fill, R.color.nuib_host_deep, "native")
        is Owner.React -> Quad(R.color.nuib_react, R.color.nuib_react_fill, R.color.nuib_react_deep, owner.name)
      }
      outline.color = context.color(stroke)
      outline.pathEffect = if (owner == Owner.Native) dash else null
      canvas.drawRoundRect(rect, radius, radius, outline)
      // The tag sits on the top edge, at the right.
      val padX = context.dp(6f).toFloat()
      val width = text.measureText(name) + padX * 2
      val height = text.textSize + context.dp(6f)
      val tag = RectF(rect.right - width - context.dp(6f), rect.top - height / 2, rect.right - context.dp(6f), rect.top + height / 2)
      fill.color = context.color(tagFill)
      canvas.drawRoundRect(tag, context.dp(6f).toFloat(), context.dp(6f).toFloat(), fill)
      text.color = context.color(tagInk)
      canvas.drawText(name, tag.left + padX, tag.centerY() - (text.ascent() + text.descent()) / 2, text)
    }
  }

  private data class Quad(val stroke: Int, val fill: Int, val ink: Int, val name: String)
}

/** A small drawing of where a surface sits in a native screen: host-blue frame and bars, dashed amber blocks. */
class StackDiagramView(context: Context, private val kind: Kind) : View(context) {
  enum class Kind { EMBEDDED, PUSHED, TWO, SHEET }

  private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val dp = resources.displayMetrics.density

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(resolveSize((141 * dp).toInt(), widthMeasureSpec), resolveSize((56 * dp).toInt(), heightMeasureSpec))
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val frame = RectF(dp, dp, width - dp, height - dp)
    stroke(canvas, frame, 6f, R.color.nuib_host, 1.5f, dashed = false)
    val inner = RectF(frame.left + 6 * dp, frame.top + 6 * dp, frame.right - 6 * dp, frame.bottom - 6 * dp)
    fun bar(y: Float, h: Float = 6f) = fill(canvas, RectF(frame.left + 6 * dp, y, frame.right - 6 * dp, y + h * dp), 2f, R.color.nuib_host_fill)
    fun block(rect: RectF) {
      fill(canvas, rect, 3f, R.color.nuib_react_fill)
      stroke(canvas, rect, 3f, R.color.nuib_react, 1.2f, dashed = true)
    }
    when (kind) {
      Kind.EMBEDDED -> {
        bar(inner.top)
        block(RectF(inner.left, inner.top + 10 * dp, inner.right, inner.bottom - 10 * dp))
        bar(inner.bottom - 6 * dp)
      }
      Kind.PUSHED -> {
        bar(inner.top, 5f)
        block(RectF(inner.left, inner.top + 9 * dp, inner.right, inner.bottom))
      }
      Kind.TWO -> {
        block(RectF(inner.left, inner.top, inner.right, inner.centerY() - 2 * dp))
        block(RectF(inner.left, inner.centerY() + 2 * dp, inner.left + inner.width() / 2, inner.bottom))
      }
      Kind.SHEET -> {
        paint.style = Paint.Style.FILL
        paint.color = context.color(R.color.nuib_line)
        paint.alpha = 64
        canvas.drawRoundRect(inner, 3 * dp, 3 * dp, paint)
        paint.alpha = 255
        val sheet = RectF(inner.left, inner.top + inner.height() * 0.35f, inner.right, inner.bottom)
        fill(canvas, sheet, 5f, R.color.nuib_paper)
        fill(canvas, RectF(sheet.centerX() - 8 * dp, sheet.top + 3 * dp, sheet.centerX() + 8 * dp, sheet.top + 5 * dp), 1f, R.color.nuib_host)
        block(RectF(sheet.left + 6 * dp, sheet.top + 11 * dp, sheet.right - 6 * dp, sheet.bottom - 5 * dp))
      }
    }
  }

  private fun fill(canvas: Canvas, rect: RectF, radius: Float, colorRes: Int) {
    paint.style = Paint.Style.FILL
    paint.pathEffect = null
    paint.color = context.color(colorRes)
    canvas.drawRoundRect(rect, radius * dp, radius * dp, paint)
  }

  private fun stroke(canvas: Canvas, rect: RectF, radius: Float, colorRes: Int, widthDp: Float, dashed: Boolean) {
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = widthDp * dp
    paint.pathEffect = if (dashed) DashPathEffect(floatArrayOf(3 * dp, 2 * dp), 0f) else null
    paint.color = context.color(colorRes)
    canvas.drawRoundRect(rect, radius * dp, radius * dp, paint)
  }
}

/** One of the four hosting cases on the Surfaces screen: a diagram, a title and the host type in mono. */
fun Context.caseCard(number: Int, kind: StackDiagramView.Kind, title: String, caption: String, action: () -> Unit): View =
  column(8f).apply {
    addWrap(TagLabel(context, "case $number", Tone.MUTED, filled = false))
    addWrap(StackDiagramView(context, kind), 8f)
    add(label(title, TypeStyle.CAPTION).apply { setTypeface(typeface, Typeface.BOLD) }, 8f)
    add(label(caption, TypeStyle.MICRO, R.color.nuib_muted), 8f)
    background = rounded(R.color.nuib_paper, null)
    val pad = dp(12f)
    setPadding(pad, pad, pad, pad)
    contentDescription = "case.$number"
    isClickable = true
    setOnClickListener { action() }
  }

/** Two views side by side at equal widths. */
fun Context.pair(first: View, second: View): View = LinearLayout(this).apply {
  orientation = LinearLayout.HORIZONTAL
  add(first, 0f, 1f)
  add(second, 12f, 1f)
}
