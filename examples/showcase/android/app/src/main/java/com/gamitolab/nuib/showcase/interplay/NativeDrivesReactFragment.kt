package com.gamitolab.nuib.showcase.interplay

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.surfaces.CaseFragment
import com.gamitolab.nuib.showcase.surfaces.SurfaceSlot
import com.gamitolab.nuib.showcase.surfaces.TagLabel
import com.gamitolab.nuib.showcase.surfaces.Tone
import com.gamitolab.nuib.showcase.surfaces.add
import com.gamitolab.nuib.showcase.surfaces.addWrap
import com.gamitolab.nuib.showcase.surfaces.column
import com.gamitolab.nuib.showcase.surfaces.isDark
import com.gamitolab.nuib.showcase.surfaces.label
import com.gamitolab.nuib.showcase.surfaces.labeledRow
import com.gamitolab.nuib.showcase.surfaces.plate
import com.gamitolab.nuib.showcase.surfaces.scrollingColumn
import com.gamitolab.nuib.showcase.surfaces.segmented
import com.gamitolab.nuib.showcase.surfaces.upcoming
import com.gamitolab.nuib.showcase.stack
import com.gamitolab.nuib.showcase.style
import com.gamitolab.showcaseui.TrailList
import com.google.android.material.materialswitch.MaterialSwitch
import com.google.android.material.slider.Slider
import kotlin.math.roundToInt

/**
 * Native controls change a React list through `updateProps`. The list filters and converts without a remount;
 * every change is one `updateProps` call, counted by the host.
 */
class NativeDrivesReactFragment : CaseFragment() {
  override val screenTitle: String get() = "Native drives React"

  private var units = TrailList.Units.KM
  private var maxKm = 25.0
  private var easyOnly = false
  private var updates = 0
  private var slot: SurfaceSlot? = null
  private var maxLabel: TextView? = null
  private var call: TextView? = null

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    val maxLabel = context.label("25 km", TypeStyle.NUMBER_SMALL, R.color.nuib_host_deep)
    val unitsControl = context.segmented(listOf("km", "mi"), 0, "drives.units") { index ->
      units = if (index == 0) TrailList.Units.KM else TrailList.Units.MI
      changed()
    }
    val slider = Slider(context).apply {
      valueFrom = 4f
      valueTo = 25f
      stepSize = 1f
      value = 25f
      contentDescription = "drives.maxKm"
      // Like a non-continuous slider: one update when the finger lifts, not one per step.
      addOnSliderTouchListener(object : Slider.OnSliderTouchListener {
        override fun onStartTrackingTouch(slider: Slider) {}

        override fun onStopTrackingTouch(slider: Slider) {
          maxKm = slider.value.toDouble()
          changed()
        }
      })
    }
    val toggle = MaterialSwitch(context).apply {
      contentDescription = "drives.easyOnly"
      setOnCheckedChangeListener { _, checked ->
        easyOnly = checked
        changed()
      }
    }
    val controls = context.column(12f).apply {
      addWrap(TagLabel(context, "native", Tone.HOST))
      add(context.labeledRow("Units", unitsControl), 12f)
      add(context.labeledRow("Longest distance", maxLabel), 12f)
      add(slider, 12f)
      add(context.labeledRow("Easy trails only", toggle), 12f)
    }
    val plate = context.plate(controls, R.color.nuib_host_fill, R.color.nuib_host)
    val call = context.label("No updateProps call yet.", TypeStyle.MICRO, R.color.nuib_muted).apply { contentDescription = "drives.call" }
    val callBox = context.plate(call, R.color.nuib_paper, R.color.nuib_host, 12f)
    val dark = context.isDark
    val slot = SurfaceSlot(context, "TrailList", 280f) {
      TrailList.view(it, items = 10.0, cell = TrailList.CellKind.IMAGE, units = units, maxKm = maxKm, easyOnly = easyOnly,
        colorScheme = if (dark) TrailList.ColorScheme.DARK else TrailList.ColorScheme.LIGHT)
    }
    slot.onState = { refreshNote() }
    this.slot = slot
    this.maxLabel = maxLabel
    this.call = call
    refreshNote()
    // React cannot call native code today: drawn only as Upcoming, opening the typed contract preview.
    val contract = context.upcoming("React calling native", "Not possible today. See what the typed contract will cover.",
      "drives.upcoming.contract") { stack?.push(ContractFragment()) }
    return context.scrollingColumn(context.column(16f, plate, callBox, slot, contract)).apply { contentDescription = "screen.nativeDrivesReact" }
  }

  override fun onPopped() {
    slot?.let { if (it.host != null) it.close() }
  }

  override fun onRecreating() {
    slot?.close()
  }

  override fun onDestroyView() {
    super.onDestroyView()
    slot = null
    maxLabel = null
    call = null
  }

  private fun props() = TrailList.props(items = 10.0, cell = TrailList.CellKind.IMAGE, units = units, maxKm = maxKm, easyOnly = easyOnly,
    colorScheme = if (requireContext().isDark) TrailList.ColorScheme.DARK else TrailList.ColorScheme.LIGHT)

  private fun changed() {
    val km = maxKm.toInt()
    maxLabel?.text = if (units == TrailList.Units.KM) "$km km" else "$km km (${(maxKm * 0.621371).roundToInt()} mi)"
    slot?.update(props())
    updates += 1
    call?.text = "updateProps({ units: \"${if (units == TrailList.Units.KM) "km" else "mi"}\", maxKm: $km, easyOnly: $easyOnly })"
    call?.style(TypeStyle.MICRO, R.color.nuib_host_deep)
    refreshNote()
  }

  private fun refreshNote() {
    slot?.setNote("props updated $updates ${if (updates == 1) "time" else "times"}${if (updates > 0) ", no remount" else ""}")
  }
}
