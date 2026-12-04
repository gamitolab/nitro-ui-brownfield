package com.gamitolab.nuib.showcase.surfaces

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.showcaseui.TrailCard
import com.gamitolab.showcaseui.TrailSaved

/**
 * Two surfaces alive at once on one runtime. `TrailCard` writes the saved trails and `TrailSaved` reads them:
 * one store, because both run in the one JavaScript runtime.
 */
class TwoSurfacesFragment : CaseFragment() {
  override val screenTitle: String get() = "Two surfaces"

  private var card: SurfaceSlot? = null
  private var saved: SurfaceSlot? = null
  private var controls: LinearLayout? = null
  private var calloutHolder: LinearLayout? = null

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    val dark = context.isDark
    val card = SurfaceSlot(context, "TrailCard", 150f) {
      TrailCard.view(it, trailId = 1.0, units = TrailCard.Units.KM, showSave = true,
        colorScheme = if (dark) TrailCard.ColorScheme.DARK else TrailCard.ColorScheme.LIGHT)
    }
    val saved = SurfaceSlot(context, "TrailSaved", 104f) {
      TrailSaved.view(it, colorScheme = if (dark) TrailSaved.ColorScheme.DARK else TrailSaved.ColorScheme.LIGHT)
    }
    val cardRow = StateRowView(context)
    val savedRow = StateRowView(context)
    card.onState = { cardRow.show(it); refresh() }
    saved.onState = { savedRow.show(it); refresh() }
    val controls = context.row(8f)
    val calloutHolder = context.column(12f)
    this.card = card
    this.saved = saved
    this.controls = controls
    this.calloutHolder = calloutHolder
    val column = context.column(16f, StatStripView(context, "one runtime"), card, cardRow, saved, savedRow, controls, calloutHolder)
    refresh()
    return context.scrollingColumn(column).apply { contentDescription = "screen.two" }
  }

  override fun onPopped() {
    card?.let { if (it.host != null) it.close() }
    saved?.let { if (it.host != null) it.close() }
    SurfacesFragment.closedNotice = "TrailCard and TrailSaved closed · hosts released"
  }

  override fun onRecreating() {
    card?.close()
    saved?.close()
  }

  override fun onDestroyView() {
    super.onDestroyView()
    card = null
    saved = null
    controls = null
    calloutHolder = null
  }

  private fun refresh() {
    val context = context ?: return
    val card = card ?: return
    val saved = saved ?: return
    val controls = controls ?: return
    val calloutHolder = calloutHolder ?: return
    controls.removeAllViews()
    calloutHolder.removeAllViews()
    val cardOpen = card.host != null
    val savedOpen = saved.host != null
    if (cardOpen) {
      controls.add(context.button("Close TrailCard", ButtonStyle.GHOST, "two.closeCard") { card.close(); refresh() }, 8f)
    }
    if (savedOpen && !cardOpen) {
      controls.add(context.button("Close TrailSaved", ButtonStyle.GHOST, "two.closeSaved") { saved.close(); refresh() }, 8f)
    }
    if (cardOpen || savedOpen) {
      controls.add(context.button("Close both", ButtonStyle.GHOST, "two.closeBoth") {
        if (card.host != null) card.close()
        if (saved.host != null) saved.close()
        refresh()
      }, 8f)
    }
    val callout = when {
      cardOpen && savedOpen ->
        context.callout("One runtime", "Both surfaces read one store in one runtime. Closing one does not touch the other.")
      savedOpen -> context.callout("One closed, one live", "TrailCard is closed. TrailSaved is still live and keeps its count.")
      cardOpen -> context.callout("One closed, one live", "TrailSaved is closed. TrailCard is still live.")
      else -> context.column(12f, context.label("Mount again to start a new host for each surface.", TypeStyle.CALLOUT, R.color.nuib_muted),
        context.callout("The runtime stays alive", "The runtime stays alive by design."))
    }
    calloutHolder.add(callout)
  }
}
