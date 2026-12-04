package com.gamitolab.nuib.showcase.compare

import android.content.Context
import android.content.res.ColorStateList
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.color
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.surfaces.rounded

/**
 * The link control of Compare: a 40 dp round button on the divider. Linked: closed link on the host
 * fill with a solid host edge; unlinked: open link on the page with a solid edge; disabled: dashed muted edge,
 * "Linking is not available".
 */
class LinkToggleView(context: Context, private val onToggle: () -> Unit) : FrameLayout(context) {
  enum class State { LINKED, UNLINKED, DISABLED }

  private val icon = ImageView(context).apply { importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO }
  private var state: State? = null

  init {
    addView(icon, LayoutParams(context.dp(20f), context.dp(20f), Gravity.CENTER))
    setOnClickListener { if (state != State.DISABLED) onToggle() }
    show(State.DISABLED)
  }

  fun show(state: State) {
    if (state == this.state) return
    this.state = state
    isEnabled = state != State.DISABLED
    background = when (state) {
      State.LINKED -> context.rounded(R.color.nuib_host_fill, R.color.nuib_host_deep, 20f, 1.5f)
      State.UNLINKED -> context.rounded(R.color.nuib_paper, R.color.nuib_host_deep, 20f, 1.5f)
      State.DISABLED -> context.rounded(R.color.nuib_page, R.color.nuib_muted, 20f, 1.5f, dashed = true)
    }
    icon.setImageResource(if (state == State.LINKED) R.drawable.ic_link else R.drawable.ic_link_off)
    icon.imageTintList = ColorStateList.valueOf(context.color(if (state == State.DISABLED) R.color.nuib_muted else R.color.nuib_host_deep))
    contentDescription = when (state) {
      State.LINKED -> "Linked. Tap to unlink the lists"
      State.UNLINKED -> "Unlinked. Tap to link the lists"
      State.DISABLED -> "Linking is not available"
    }
  }
}
