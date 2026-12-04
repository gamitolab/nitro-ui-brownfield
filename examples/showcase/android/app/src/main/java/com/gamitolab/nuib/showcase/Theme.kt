package com.gamitolab.nuib.showcase

import android.content.Context
import android.graphics.Typeface
import android.util.TypedValue
import android.widget.TextView
import androidx.core.content.ContextCompat

/**
 * The Nuib type scale. Display and text use the system face (Roboto), numbers the system monospace: the brand faces
 * (Space Grotesk, JetBrains Mono) are not bundled yet. Sizes are sp, so they follow the font scale.
 */
enum class TypeStyle(val sizeSp: Float, val bold: Boolean, val mono: Boolean) {
  TITLE(22f, true, false),
  HEADING(17f, true, false),
  BODY(16f, false, false),
  CALLOUT(15f, false, false),
  CAPTION(13f, false, false),
  MICRO(11f, false, true),
  NUMBER(22f, false, true),
  NUMBER_SMALL(15f, false, true),
}

fun TextView.style(type: TypeStyle, colorRes: Int = R.color.nuib_ink) {
  setTextSize(TypedValue.COMPLEX_UNIT_SP, type.sizeSp)
  val family = if (type.mono) Typeface.MONOSPACE else Typeface.SANS_SERIF
  typeface = Typeface.create(family, if (type.bold) Typeface.BOLD else Typeface.NORMAL)
  setTextColor(ContextCompat.getColor(context, colorRes))
}

fun Context.dp(value: Float): Int = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, resources.displayMetrics).toInt()

fun Context.color(res: Int): Int = ContextCompat.getColor(this, res)
