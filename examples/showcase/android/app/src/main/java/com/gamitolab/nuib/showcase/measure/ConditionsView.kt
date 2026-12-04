package com.gamitolab.nuib.showcase.measure

import android.content.Context
import android.text.TextUtils
import android.view.View
import android.widget.GridLayout
import android.widget.LinearLayout
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.instruments.Format
import com.gamitolab.nuib.showcase.instruments.RunConditions
import com.gamitolab.nuib.showcase.instruments.RunConditions.NotRepresentativeReason
import com.gamitolab.nuib.showcase.surfaces.TagLabel
import com.gamitolab.nuib.showcase.surfaces.Tone
import com.gamitolab.nuib.showcase.surfaces.add
import com.gamitolab.nuib.showcase.surfaces.addWrap
import com.gamitolab.nuib.showcase.surfaces.label
import com.gamitolab.nuib.showcase.surfaces.rounded
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * The conditions a number is taken under (`P-conditions`): one line (compact) or a grid of eight cells (detail). When
 * the "Not representative" rule applies, a red stamp names the reasons above them.
 */
class ConditionsView(context: Context, private val detail: Boolean) : LinearLayout(context) {
  private val stampRow = LinearLayout(context).apply { orientation = HORIZONTAL; gravity = android.view.Gravity.CENTER_VERTICAL }
  private val reason = context.label("", TypeStyle.CAPTION).apply { setSingleLine(); ellipsize = TextUtils.TruncateAt.END }
  private val line = context.label("", TypeStyle.CAPTION).apply { setSingleLine(); ellipsize = TextUtils.TruncateAt.END }
  private val grid = GridLayout(context).apply { columnCount = 2 }

  init {
    orientation = VERTICAL
    contentDescription = if (detail) "conditions.detail" else "conditions"
    stampRow.addWrap(TagLabel(context, "Not representative", Tone.RISK))
    stampRow.add(reason, 8f, 1f)
    stampRow.contentDescription = "conditions.stamp"
    add(stampRow, 0f)
    if (detail) add(grid, 12f) else add(line, 4f)
  }

  fun show(conditions: RunConditions) {
    val reasons = conditions.notRepresentativeReasons
    val stamped = reasons.isNotEmpty()
    stampRow.visibility = if (stamped) View.VISIBLE else View.GONE
    reason.text = reasons.joinToString(" · ") { short(it, conditions) }
    background = if (stamped) context.rounded(R.color.nuib_risk_fill, R.color.nuib_risk, 10f)
    else context.rounded(R.color.nuib_paper, R.color.nuib_hairline, 10f, 1f)
    val pad = context.dp(if (detail) 14f else if (stamped) 8f else 10f)
    setPadding(context.dp(12f), pad, context.dp(12f), pad)
    if (detail) {
      grid.removeAllViews()
      cells(conditions).forEach { (title, value) ->
        val cell = LinearLayout(context).apply {
          orientation = VERTICAL
          addWrap(context.label(title, TypeStyle.MICRO, R.color.nuib_muted).apply { typeface = android.graphics.Typeface.SANS_SERIF })
          add(context.label(value, TypeStyle.CAPTION).apply {
            typeface = android.graphics.Typeface.MONOSPACE
            setSingleLine()
            ellipsize = TextUtils.TruncateAt.END
          }, 2f)
          contentDescription = "conditions.$title"
        }
        grid.addView(cell, GridLayout.LayoutParams(GridLayout.spec(GridLayout.UNDEFINED), GridLayout.spec(GridLayout.UNDEFINED, 1f)).apply {
          width = 0
          setMargins(0, 0, context.dp(12f), context.dp(10f))
        })
      }
    } else {
      line.text = line(conditions)
    }
  }

  companion object {
    /** "Pixel 9 (emulator) · Android 17 · Debug · embedded · 60 Hz", with the power mode and thermal state when off normal. */
    fun line(conditions: RunConditions): String {
      val parts = mutableListOf(
        conditions.deviceModel + if (conditions.isSimulator) " (emulator)" else "",
        conditions.osVersion,
        build(conditions),
        bundle(conditions),
        refresh(conditions.refreshRateHz),
      )
      if (conditions.lowPowerMode) parts += "Battery Saver"
      if (conditions.thermalState != RunConditions.ThermalState.NOMINAL) parts += "thermal ${conditions.thermalState.serialized}"
      return parts.joinToString(" · ")
    }

    fun cells(conditions: RunConditions): List<Pair<String, String>> = listOf(
      "Device" to conditions.deviceModel,
      "OS" to conditions.osVersion,
      "Build configuration" to build(conditions),
      "Bundle source" to bundle(conditions),
      "Refresh rate" to refresh(conditions.refreshRateHz),
      "Power mode" to if (conditions.lowPowerMode) "Battery Saver" else "Normal",
      "Thermal state" to conditions.thermalState.serialized.replaceFirstChar { it.uppercase() },
      "Runs on" to if (conditions.isSimulator) "Emulator" else "Device",
    )

    fun build(conditions: RunConditions): String =
      if (conditions.buildConfiguration == RunConditions.BuildConfiguration.DEBUG) "Debug" else "Release"

    fun bundle(conditions: RunConditions): String =
      if (conditions.bundleSource == RunConditions.BundleSource.EMBEDDED) "embedded" else "dev server"

    /** Whole rates without a decimal ("60 Hz"), others with one ("59.9 Hz"). */
    fun refresh(hz: Double): String =
      if (abs(hz - hz.roundToInt()) < 0.05) "${hz.roundToInt()} Hz" else "${Format.oneDecimal(hz)} Hz"

    /** The short name of a reason, for the stamp line. */
    fun short(reason: NotRepresentativeReason, conditions: RunConditions): String =
      when (reason) {
        NotRepresentativeReason.DEBUG_BUILD -> "Debug build"
        NotRepresentativeReason.SIMULATOR -> "emulator"
        NotRepresentativeReason.DEV_SERVER -> "dev server"
        NotRepresentativeReason.LOW_POWER_MODE -> "Battery Saver"
        NotRepresentativeReason.THERMAL_STATE ->
          if (conditions.thermalState == RunConditions.ThermalState.UNKNOWN) "thermal state unknown" else "thermal pressure"
      }

    /** The reasons as a sentence, for the "Why results are stamped" callout. */
    fun sentence(conditions: RunConditions): String {
      val clauses = conditions.notRepresentativeReasons.map { reason ->
        when (reason) {
          NotRepresentativeReason.DEBUG_BUILD -> "this is a Debug build"
          NotRepresentativeReason.SIMULATOR -> "it runs on an emulator"
          NotRepresentativeReason.DEV_SERVER -> "its bundle comes from the dev server"
          NotRepresentativeReason.LOW_POWER_MODE -> "Battery Saver is on"
          NotRepresentativeReason.THERMAL_STATE ->
            if (conditions.thermalState == RunConditions.ThermalState.UNKNOWN) "the thermal state cannot be read on this Android version"
            else "the thermal state is ${conditions.thermalState.serialized}, above fair"
        }
      }
      val joined = when (clauses.size) {
        0 -> return ""
        1 -> clauses[0]
        else -> clauses.dropLast(1).joinToString(", ") + " and " + clauses.last()
      }
      return "This session is stamped because $joined. Its results carry the stamp Not representative and are never " +
        "mixed with other results."
    }
  }
}
