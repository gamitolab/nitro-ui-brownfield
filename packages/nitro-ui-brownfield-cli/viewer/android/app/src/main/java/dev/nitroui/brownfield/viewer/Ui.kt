package dev.nitroui.brownfield.viewer

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Small view helpers: the viewer builds its views in code. Every view a test reaches has a tag (the iOS viewer's
 * accessibility identifiers, with the same names): `viewer.apply`, `field.<path>`, `surface.<name>`, …
 */
object Ui {
  fun dp(context: Context, value: Number): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), context.resources.displayMetrics).toInt()

  fun column(context: Context, padding: Int = 0): LinearLayout =
    LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      val pixels = dp(context, padding)
      setPadding(pixels, pixels, pixels, pixels)
    }

  fun row(context: Context): LinearLayout = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }

  fun text(context: Context, value: String, size: Float = 15f, tag: String? = null, bold: Boolean = false, color: Int? = null): TextView =
    TextView(context).apply {
      text = value
      textSize = size
      if (bold) setTypeface(typeface, Typeface.BOLD)
      if (color != null) setTextColor(color)
      if (tag != null) this.tag = tag
    }

  fun caption(context: Context, value: String, tag: String? = null): TextView = text(context, value, 12f, tag, color = Color.GRAY)

  fun button(context: Context, title: String, tag: String? = null, action: () -> Unit): Button =
    Button(context).apply {
      text = title
      isAllCaps = false
      if (tag != null) this.tag = tag
      setOnClickListener { action() }
    }

  /** A titled group of the detail screen. */
  fun card(context: Context, title: String, tag: String? = null): Pair<LinearLayout, LinearLayout> {
    val card = column(context, 12)
    card.background = GradientDrawable().apply {
      cornerRadius = dp(context, 12).toFloat()
      setColor(Color.argb(18, 0, 0, 0))
    }
    if (tag != null) card.tag = tag
    card.addView(text(context, title.uppercase(), 12f, bold = true, color = Color.GRAY))
    val content = column(context)
    card.addView(content)
    return card to content
  }

  fun matchWidth(height: Int = ViewGroup.LayoutParams.WRAP_CONTENT, top: Int = 0): LinearLayout.LayoutParams =
    LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, height).apply { topMargin = top }

  fun weighted(): LinearLayout.LayoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)

  fun View.withTag(value: String): View = apply { tag = value }

  /**
   * Sets [view] as the Activity's content, padded by the system bars, the display cutout and the keyboard: with
   * targetSdk 35+ the window is edge to edge, so content would otherwise draw under the bars.
   */
  fun setContent(activity: android.app.Activity, view: View) {
    activity.setContentView(view)
    val base = intArrayOf(view.paddingLeft, view.paddingTop, view.paddingRight, view.paddingBottom)
    androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(view) { target, insets ->
      val type = androidx.core.view.WindowInsetsCompat.Type.systemBars() or androidx.core.view.WindowInsetsCompat.Type.displayCutout() or androidx.core.view.WindowInsetsCompat.Type.ime()
      val bars = insets.getInsets(type)
      target.setPadding(base[0] + bars.left, base[1] + bars.top, base[2] + bars.right, base[3] + bars.bottom)
      insets
    }
    androidx.core.view.ViewCompat.requestApplyInsets(view)
  }
}
