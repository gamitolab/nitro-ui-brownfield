package com.gamitolab.nuib.showcase.compare

import android.content.Context
import android.graphics.Typeface
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.surfaces.TagLabel
import com.gamitolab.nuib.showcase.surfaces.Tone
import com.gamitolab.nuib.showcase.surfaces.addWrap
import com.gamitolab.nuib.showcase.surfaces.label

/** Where a list column sits: left of the link control, right of it, or alone at full width (a solo run). */
enum class ColumnSide { START, END, FULL }

object ListColumns {
  /** The header's height: the same on both columns and on a solo run, so the lists start at the same y. */
  const val HEADER_DP = 48f

  /** The link control's gutter kept free on the side of a column that touches it. */
  const val GUTTER_DP = 18f
}

/**
 * The header of the design: the owner tag ("native list" / "Nitro UI list") and the widget's name in mono
 * (`RecyclerView` / `surface TrailList`). The side next to the link control keeps [ListColumns.GUTTER_DP] free.
 */
internal fun Context.listColumnHeader(tag: String, tone: Tone, caption: String, side: ColumnSide): View =
  LinearLayout(this).apply {
    orientation = LinearLayout.VERTICAL
    gravity = Gravity.CENTER_VERTICAL or if (side == ColumnSide.END) Gravity.END else Gravity.START
    val near = dp(8f)
    val far = dp(8f + ListColumns.GUTTER_DP)
    when (side) {
      ColumnSide.START -> setPadding(near, 0, far, 0)
      ColumnSide.END -> setPadding(far, 0, near, 0)
      ColumnSide.FULL -> setPadding(dp(16f), 0, dp(16f), 0)
    }
    addWrap(TagLabel(context, tag, tone))
    addWrap(label(caption, TypeStyle.MICRO, R.color.nuib_muted).apply { typeface = Typeface.MONOSPACE }, 2f)
  }
