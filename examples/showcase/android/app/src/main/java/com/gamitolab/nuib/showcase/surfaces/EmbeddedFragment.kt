package com.gamitolab.nuib.showcase.surfaces

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.Trails
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.showcaseui.TrailCard
import nitroui.brownfield.SurfaceState

/**
 * One React block inside a native screen. Native code changes its props while it is on screen, makes it fail
 * and closes it.
 */
class EmbeddedFragment : CaseFragment() {
  override val screenTitle: String get() = "Trail of the day"

  private var units = TrailCard.Units.KM
  private var failing = false
  private var slot: SurfaceSlot? = null
  private var stateRow: StateRowView? = null
  private var call: TextView? = null
  private var caption: TextView? = null

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    val header = context.column(2f, context.label(Trails.all(context)[0].name, TypeStyle.TITLE),
      context.label("This header is native.", TypeStyle.CAPTION, R.color.nuib_muted))
    val unitsRow = context.labeledRow("Units", context.segmented(listOf("km", "mi"), units.ordinal, "embedded.units") { index ->
      setUnits(if (index == 0) TrailCard.Units.KM else TrailCard.Units.MI)
    })
    val scheme = if (context.isDark) TrailCard.ColorScheme.DARK else TrailCard.ColorScheme.LIGHT
    val slot = SurfaceSlot(context, "TrailCard", 104f) { TrailCard.view(it, trailId = 1.0, units = units, fail = failing, colorScheme = scheme) }
    slot.onState = { stateChanged(it) }
    slot.onRetry = {
      failing = false
      slot.update(props()) // a failed surface keeps valid props for its next retry()
    }
    val stateRow = StateRowView(context)
    val call = context.label("", TypeStyle.MICRO, R.color.nuib_host_deep).apply {
      visibility = View.GONE
      contentDescription = "embedded.call"
    }
    val caption = context.label("", TypeStyle.CALLOUT, R.color.nuib_muted).apply { contentDescription = "embedded.caption" }
    val rows = context.column(1f,
      context.listRow("Show on the map", chevron = true),
      context.listRow("Close the surface", "close()", description = "embedded.close") { this.slot?.close() },
      context.listRow("Fail the surface", "renderException", description = "embedded.fail") { fail() },
    )
    this.slot = slot
    this.stateRow = stateRow
    this.call = call
    this.caption = caption
    val column = context.column(16f, header, unitsRow, slot, stateRow, call, caption, rows,
      context.callout("Note", "Only the amber block is React. The header, the units control and these rows are native views of the host."))
    stateChanged(slot.state)
    return context.scrollingColumn(column).apply { contentDescription = "screen.embedded" }
  }

  override fun onPopped() {
    val slot = slot ?: return
    if (slot.host != null) {
      slot.close()
      SurfacesFragment.closedNotice = "TrailCard closed · host released"
    }
  }

  override fun onRecreating() {
    slot?.close()
  }

  override fun onDestroyView() {
    super.onDestroyView()
    slot = null
    stateRow = null
    call = null
    caption = null
  }

  private fun scheme() = if (requireContext().isDark) TrailCard.ColorScheme.DARK else TrailCard.ColorScheme.LIGHT

  private fun props() = TrailCard.props(trailId = 1.0, units = units, fail = failing, colorScheme = scheme())

  private fun setUnits(units: TrailCard.Units) {
    this.units = units
    val slot = slot ?: return
    slot.update(props())
    if (slot.state != SurfaceState.Live) return
    slot.setNote("props updated, no remount")
    call?.text = "updateProps({ units: \"${if (units == TrailCard.Units.KM) "km" else "mi"}\" })"
    call?.visibility = View.VISIBLE
    caption?.text = "Same surface, same React root. Props changed, nothing remounted."
  }

  private fun fail() {
    failing = true
    slot?.update(props())
  }

  private fun stateChanged(state: SurfaceState) {
    stateRow?.show(state)
    call?.visibility = View.GONE
    caption?.text = when (state) {
      SurfaceState.Described, SurfaceState.Mounting -> "The native screen does not wait for React."
      SurfaceState.Live -> "The surface is mounted inside the host screen. The host owns its frame."
      is SurfaceState.Failed -> "Only this surface failed. The host fallback shows and the rest of the screen carries on."
      SurfaceState.Closed, SurfaceState.Suspended -> "Host view and React root released. The runtime stays alive by design."
    }
  }
}
