package com.gamitolab.nuib.showcase.surfaces

import android.content.DialogInterface
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.os.bundleOf
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.Trails
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.color
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.nativeTrailRow
import com.gamitolab.showcaseui.TrailDetail
import com.google.android.material.bottomsheet.BottomSheetDialogFragment
import nitroui.brownfield.SurfaceState

/**
 * A surface presented in a native sheet. A native list of trails; a row opens a sheet whose content is the
 * compact `TrailDetail` surface. Dismissing the sheet closes the surface.
 */
class SheetCaseFragment : CaseFragment() {
  override val screenTitle: String get() = "Trails"

  private var content: LinearLayout? = null
  private var banner: View? = null
  private var lastTrailId = 1

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    lastTrailId = savedInstanceState?.getInt(KEY_LAST, 1) ?: 1
    val column = context.column(16f)
    Trails.all(context).take(6).forEachIndexed { index, trail ->
      val row = context.nativeTrailRow(trail).apply {
        contentDescription = "sheet.row.${index + 1}"
        isClickable = true
        setOnClickListener { open(trail.id) }
      }
      column.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, context.dp(72f)).apply {
        if (index > 0) topMargin = context.dp(16f)
      })
    }
    content = column
    return context.scrollingColumn(column).apply { contentDescription = "screen.sheet" }
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    outState.putInt(KEY_LAST, lastTrailId)
  }

  override fun onDestroyView() {
    super.onDestroyView()
    content = null
    banner = null
  }

  private fun open(trailId: Int) {
    banner?.let { content?.removeView(it) }
    banner = null
    lastTrailId = trailId
    TrailSheetFragment.newInstance(trailId).show(childFragmentManager, "trailSheet")
  }

  /** Called by the sheet once it was dismissed and its surface closed. */
  fun showClosed() {
    val content = content ?: return
    val made = requireContext().banner(
      "TrailDetail closed · host released · ${SurfaceRegistry.live.size} live surfaces",
      "Open again" to { open(lastTrailId) },
    )
    made.contentDescription = "sheet.closedBanner"
    content.addView(made, 0, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
      bottomMargin = requireContext().dp(16f)
    })
    banner = made
  }

  private companion object {
    const val KEY_LAST = "lastTrailId"
  }
}

/** The native sheet of the sheet case, holding the compact `TrailDetail` surface. */
class TrailSheetFragment : BottomSheetDialogFragment() {
  private var slot: SurfaceSlot? = null
  private var stateRow: StateRowView? = null
  private var caption: TextView? = null

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    val trailId = requireArguments().getInt(ARG_TRAIL)
    val scheme = if (context.isDark) TrailDetail.ColorScheme.DARK else TrailDetail.ColorScheme.LIGHT
    val slot = SurfaceSlot(context, "TrailDetail", 190f) { TrailDetail.view(it, trailId = trailId.toDouble(), compact = true, colorScheme = scheme) }
    val stateRow = StateRowView(context)
    val caption = context.label("", TypeStyle.CALLOUT, R.color.nuib_muted)
    slot.onState = { stateChanged(it) }
    this.slot = slot
    this.stateRow = stateRow
    this.caption = caption
    stateChanged(slot.state)
    return context.column(8f, slot, stateRow, caption).apply {
      setBackgroundColor(context.color(R.color.nuib_page))
      setPadding(context.dp(16f), context.dp(24f), context.dp(16f), context.dp(24f))
      contentDescription = "screen.trailSheet"
    }
  }

  override fun onDismiss(dialog: DialogInterface) {
    super.onDismiss(dialog)
    val slot = slot ?: return
    if (activity?.isChangingConfigurations == true || slot.host == null) return
    slot.close()
    (parentFragment as? SheetCaseFragment)?.showClosed()
  }

  override fun onDestroyView() {
    // A configuration change rebuilds the sheet and its slot with a new host.
    slot?.let { if (it.host != null) it.close() }
    slot = null
    stateRow = null
    caption = null
    super.onDestroyView()
  }

  private fun stateChanged(state: SurfaceState) {
    stateRow?.show(state)
    caption?.text = when (state) {
      SurfaceState.Described, SurfaceState.Mounting -> "The sheet is up. The surface is mounting inside it."
      SurfaceState.Live -> "TrailDetail in a compact form. The sheet itself is native."
      is SurfaceState.Failed -> "TrailDetail failed: ${cause(state)}."
      SurfaceState.Closed, SurfaceState.Suspended -> "Closed: host released."
    }
  }

  companion object {
    private const val ARG_TRAIL = "trailId"

    fun newInstance(trailId: Int) = TrailSheetFragment().apply { arguments = bundleOf(ARG_TRAIL to trailId) }
  }
}
