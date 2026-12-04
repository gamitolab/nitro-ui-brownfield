package com.gamitolab.nuib.showcase.compare

import android.app.Dialog
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import androidx.core.widget.NestedScrollView
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.color
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.surfaces.ButtonStyle
import com.gamitolab.nuib.showcase.surfaces.add
import com.gamitolab.nuib.showcase.surfaces.addSpacer
import com.gamitolab.nuib.showcase.surfaces.addWrap
import com.gamitolab.nuib.showcase.surfaces.button
import com.gamitolab.nuib.showcase.surfaces.column
import com.gamitolab.nuib.showcase.surfaces.label
import com.gamitolab.nuib.showcase.surfaces.row
import com.gamitolab.nuib.showcase.surfaces.segmented
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.bottomsheet.BottomSheetDialogFragment
import com.google.android.material.bottomsheet.BottomSheetDragHandleView

/**
 * The stress controls of Compare, in a bottom sheet with a drag handle. The choices are a draft
 * until "Apply", which closes the sheet and hands the settings to [CompareFragment]: both lists always get the same
 * settings. The sheet is shown on the Compare screen's child fragment manager, so the system can restore it.
 */
class StressControlsSheet : BottomSheetDialogFragment() {
  private var draft = CompareSettings.current

  override fun onCreateDialog(savedInstanceState: Bundle?): Dialog =
    (super.onCreateDialog(savedInstanceState) as BottomSheetDialog).apply {
      behavior.state = BottomSheetBehavior.STATE_EXPANDED
      behavior.skipCollapsed = true
    }

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    savedInstanceState?.let { saved ->
      draft = CompareSettings(
        items = saved.getInt(KEY_ITEMS),
        cell = CompareSettings.Cell.entries[saved.getInt(KEY_CELL)],
        speed = CompareSettings.Speed.entries[saved.getInt(KEY_SPEED)],
        runLengthS = saved.getInt(KEY_LENGTH),
      )
    }
    val items = section("Items", "same on both lists",
      context.segmented(CompareSettings.ITEMS.map(::thousands), CompareSettings.ITEMS.indexOf(draft.items), "stress.items") { index ->
        draft = draft.copy(items = CompareSettings.ITEMS[index])
      })
    val cell = section("Cell", "image or text",
      context.segmented(CompareSettings.Cell.entries.map { it.title }, draft.cell.ordinal, "stress.cell") { index ->
        draft = draft.copy(cell = CompareSettings.Cell.entries[index])
      })
    val speed = section("Scroll speed", "solo runs and fling",
      context.segmented(CompareSettings.Speed.entries.map { it.title }, draft.speed.ordinal, "stress.speed") { index ->
        draft = draft.copy(speed = CompareSettings.Speed.entries[index])
      })
    val length = section("Run length", "solo runs",
      context.segmented(CompareSettings.RUN_LENGTHS_S.map { "$it s" }, CompareSettings.RUN_LENGTHS_S.indexOf(draft.runLengthS), "stress.runLength") { index ->
        draft = draft.copy(runLengthS = CompareSettings.RUN_LENGTHS_S[index])
      })
    val apply = context.button("Apply", ButtonStyle.PRIMARY, "stress.apply") {
      CompareSettings.current = draft
      (parentFragment as? CompareFragment)?.applySettings()
      dismiss()
    }
    val video = context.row(4f, context.label("Video layout", TypeStyle.CAPTION, R.color.nuib_muted)).apply {
      addSpacer()
      add(context.button("Landscape phone", ButtonStyle.GHOST, "stress.landscape") { openLayout("Landscape phone") }, 4f)
      add(context.button("Tablet", ButtonStyle.GHOST, "stress.tablet") { openLayout("Tablet") }, 4f)
    }
    val content = context.column(20f,
      context.label("Stress controls", TypeStyle.TITLE),
      items, cell, speed, length,
      context.label("Both lists always get the same settings.", TypeStyle.CALLOUT, R.color.nuib_muted),
      apply, video,
    ).apply { setPadding(context.dp(16f), 0, context.dp(16f), context.dp(24f)) }
    val sheet = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(context.color(R.color.nuib_page))
      contentDescription = "screen.stressControls"
      addView(BottomSheetDragHandleView(context), LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
      addView(content)
    }
    return NestedScrollView(context).apply { addView(sheet) }
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    outState.putInt(KEY_ITEMS, draft.items)
    outState.putInt(KEY_CELL, draft.cell.ordinal)
    outState.putInt(KEY_SPEED, draft.speed.ordinal)
    outState.putInt(KEY_LENGTH, draft.runLengthS)
  }

  /** A label and its caption above a full-width segmented control. */
  private fun section(title: String, caption: String, control: View): View {
    val context = requireContext()
    // The segments share the width equally.
    (control as? LinearLayout)?.let { group ->
      for (index in 0 until group.childCount) {
        group.getChildAt(index).layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
      }
    }
    return context.column(8f).apply {
      addWrap(context.row(8f, context.label(title, TypeStyle.HEADING), context.label(caption, TypeStyle.CAPTION, R.color.nuib_muted)))
      add(control, 8f)
    }
  }

  private fun openLayout(title: String) {
    val parent = parentFragment as? CompareFragment
    dismiss()
    parent?.openPlaceholder("layout", title, "The video layouts of the comparison ($title) are not built yet.")
  }

  private companion object {
    const val KEY_ITEMS = "items"
    const val KEY_CELL = "cell"
    const val KEY_SPEED = "speed"
    const val KEY_LENGTH = "runLength"

    fun thousands(value: Int): String = value.toString().reversed().chunked(3).joinToString(",").reversed()
  }
}
