package com.gamitolab.nuib.showcase.interplay

import android.content.Context
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import com.gamitolab.nuib.showcase.Destination
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.color
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.stack
import com.gamitolab.nuib.showcase.style
import com.gamitolab.nuib.showcase.surfaces.ButtonStyle
import com.gamitolab.nuib.showcase.surfaces.CaseFragment
import com.gamitolab.nuib.showcase.surfaces.StateRowView
import com.gamitolab.nuib.showcase.surfaces.SurfaceSlot
import com.gamitolab.nuib.showcase.surfaces.add
import com.gamitolab.nuib.showcase.surfaces.addWrap
import com.gamitolab.nuib.showcase.surfaces.banner
import com.gamitolab.nuib.showcase.surfaces.button
import com.gamitolab.nuib.showcase.surfaces.column
import com.gamitolab.nuib.showcase.surfaces.isDark
import com.gamitolab.nuib.showcase.surfaces.rounded
import com.gamitolab.nuib.showcase.surfaces.row
import com.gamitolab.showcaseui.TrailNotes

/** The links under the Interplay title: one chip per screen of the section, the current one in host blue. */
fun Context.interplayNav(active: String, open: (String) -> Unit): View {
  fun chip(title: String): View = TextView(this).apply {
    text = title
    val current = title == active
    style(TypeStyle.CAPTION, if (current) R.color.nuib_host_deep else R.color.nuib_muted)
    background = rounded(if (current) R.color.nuib_host_fill else R.color.nuib_paper, R.color.nuib_hairline, 999f, 1f)
    setPadding(dp(14f), dp(8f), dp(14f), dp(8f))
    contentDescription = "interplay.nav.$title"
    isClickable = true
    setOnClickListener { open(title) }
  }
  return column(8f).apply {
    addWrap(row(8f, chip("Keyboard"), chip("Native drives React")))
    addWrap(row(8f, chip("Back"), chip("Developer loop")), 8f)
  }
}

/**
 * A React text field (`TrailNotes`) with the system keyboard, and a native bar that sits on the keyboard.
 * Native code cannot read the field, so "Save note" asks React to save through `updateProps` (`saveRequest`).
 * This is also the root of the Interplay tab: its links open native drives React and the planner.
 */
class InterplayFragment : CaseFragment() {
  override val screenTitle: String get() = Destination.INTERPLAY.title

  private var content: LinearLayout? = null
  private var slot: SurfaceSlot? = null
  private var notice: View? = null
  private var saveRequests = 0

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    saveRequests = savedInstanceState?.getInt(KEY_SAVES, 0) ?: 0
    val dark = context.isDark
    val slot = SurfaceSlot(context, "TrailNotes", 260f) {
      TrailNotes.view(it, trailId = 1.0, saveRequest = saveRequests.toDouble(), showKeyboardInset = true,
        colorScheme = if (dark) TrailNotes.ColorScheme.DARK else TrailNotes.ColorScheme.LIGHT)
    }
    val stateRow = StateRowView(context)
    slot.onState = { stateRow.show(it) }
    val column = context.column(16f, context.interplayNav("Keyboard") { open(it) }, slot, stateRow)
    this.content = column
    this.slot = slot

    val scroll = ScrollView(context).apply {
      column.setPadding(context.dp(16f), context.dp(16f), context.dp(16f), context.dp(16f))
      addView(column, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
    val save = context.button("Save note", ButtonStyle.PRIMARY, "interplay.saveNote") { saveNote() }
    val bar = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(context.color(R.color.nuib_paper))
      elevation = context.dp(6f).toFloat()
      contentDescription = "interplay.bar"
      minimumHeight = context.dp(64f)
      setPadding(context.dp(16f), context.dp(8f), context.dp(16f), context.dp(8f))
      add(save)
    }
    val root = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(context.color(R.color.nuib_page))
      contentDescription = "screen.interplay"
      addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
      addView(bar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
    // The bar sits at the bottom of the screen: MainActivity lifts the whole content above the keyboard.
    return root
  }

  override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
    super.onViewCreated(view, savedInstanceState)
    showNotice()
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    outState.putInt(KEY_SAVES, saveRequests)
  }

  override fun onRecreating() {
    slot?.close()
  }

  override fun onDestroyView() {
    super.onDestroyView()
    content = null
    slot = null
    notice = null
  }

  override fun onCovered(hidden: Boolean) {
    if (!hidden) showNotice()
  }

  private fun showNotice() {
    val content = content ?: return
    notice?.let { content.removeView(it) }
    notice = null
    val text = plannerNotice ?: return
    plannerNotice = null
    val plate = requireContext().banner(text)
    plate.contentDescription = "interplay.plannerNotice"
    content.addView(plate, 1, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
      topMargin = requireContext().dp(16f)
    })
    notice = plate
  }

  private fun props() = TrailNotes.props(trailId = 1.0, saveRequest = saveRequests.toDouble(), showKeyboardInset = true,
    colorScheme = if (requireContext().isDark) TrailNotes.ColorScheme.DARK else TrailNotes.ColorScheme.LIGHT)

  private fun saveNote() {
    saveRequests += 1
    slot?.update(props())
  }

  private fun open(title: String) {
    when (title) {
      "Native drives React" -> stack?.push(NativeDrivesReactFragment())
      "Back" -> stack?.push(PlannerFragment())
      "Developer loop" -> stack?.push(DevLoopFragment())
    }
  }

  companion object {
    private const val KEY_SAVES = "saveRequests"

    /** A line the planner leaves when the planner surface closed, shown once here. */
    var plannerNotice: String? = null
  }
}
