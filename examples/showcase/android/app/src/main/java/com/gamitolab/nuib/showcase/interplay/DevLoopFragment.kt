package com.gamitolab.nuib.showcase.interplay

import android.content.Context
import android.graphics.Typeface
import android.os.Bundle
import android.os.SystemClock
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.instruments.RunConditions
import com.gamitolab.nuib.showcase.measure.ConditionsProbe
import com.gamitolab.nuib.showcase.measure.ConditionsView
import com.gamitolab.nuib.showcase.surfaces.ButtonStyle
import com.gamitolab.nuib.showcase.surfaces.CaseFragment
import com.gamitolab.nuib.showcase.surfaces.SurfaceSlot
import com.gamitolab.nuib.showcase.surfaces.TagLabel
import com.gamitolab.nuib.showcase.surfaces.Tone
import com.gamitolab.nuib.showcase.surfaces.add
import com.gamitolab.nuib.showcase.surfaces.addWrap
import com.gamitolab.nuib.showcase.surfaces.button
import com.gamitolab.nuib.showcase.surfaces.column
import com.gamitolab.nuib.showcase.surfaces.isDark
import com.gamitolab.nuib.showcase.surfaces.label
import com.gamitolab.nuib.showcase.surfaces.labeledRow
import com.gamitolab.nuib.showcase.surfaces.plate
import com.gamitolab.nuib.showcase.surfaces.rounded
import com.gamitolab.nuib.showcase.surfaces.row
import com.gamitolab.nuib.showcase.surfaces.scrollingColumn
import com.gamitolab.nuib.showcase.surfaces.segmented
import com.gamitolab.nuib.showcase.surfaces.upcoming
import com.gamitolab.showcaseui.TrailCard
import com.google.android.material.progressindicator.CircularProgressIndicator
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import nitroui.brownfield.BootReport
import nitroui.brownfield.BrownfieldRuntime
import nitroui.brownfield.BrownfieldRuntimeListener
import nitroui.brownfield.SurfaceFailure
import nitroui.brownfield.SurfaceState

/**
 * What the app knows about its bundle loads. The runtime reports every finished boot, the first one and each one after
 * a restart (`onBootFinished`); the app keeps the wall-clock time of the last one. Installed once from the Application.
 */
object DevLoopStore {
  /** The time of day the last boot finished, or null before the first boot. */
  var lastLoadAt: Long? = null
    private set

  /** The last measured reload: from the `restart()` call to the next `live` of the screen's TrailCard, in ms. */
  var lastReloadMs: Long? = null

  private val listener = object : BrownfieldRuntimeListener {
    override fun onBootFinished(report: BootReport) {
      lastLoadAt = System.currentTimeMillis()
    }
  }

  fun install() = BrownfieldRuntime.addListener(listener)

  fun timeOfDay(at: Long): String = SimpleDateFormat("HH:mm:ss", Locale.US).format(Date(at))
}

/**
 * The developer loop. It shows only what the app knows (the library has no live dev-server connection to
 * observe): the bundle source this build configured, the build configuration, the last load, and a reload that calls
 * the documented `BrownfieldRuntime.restart()` and is timed to the next `live` of the TrailCard below. The steps of the
 * loop are instructions, not live state. The connection state is an Upcoming block.
 */
class DevLoopFragment : CaseFragment() {
  override val screenTitle: String get() = "Developer loop"

  private enum class Phase { IDLE, RELOADING, UPDATED, FAILED }

  private var units = TrailCard.Units.KM
  private var phase = Phase.IDLE
  private var restartAt = 0L
  /** True once the card left `live` after the restart call; the next `live` ends the reload. */
  private var leftLive = false
  private var slot: SurfaceSlot? = null
  private var reload: TextView? = null
  private var progress: View? = null
  private var lastLoad: TextView? = null
  private var tag: TextView? = null
  private var untouched: TextView? = null

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    savedInstanceState?.getString(KEY_UNITS)?.let { name -> units = TrailCard.Units.valueOf(name) }
    val conditions = ConditionsProbe.current(requireActivity())
    val strip = ConditionsView(context, detail = false).apply { show(conditions) }

    val slot = SurfaceSlot(context, "TrailCard", 104f, fallback = { fallbackContext, failure -> fallback(fallbackContext, failure) }) {
      TrailCard.view(it, trailId = 1.0, units = units, colorScheme = scheme(it))
    }
    slot.onState = { state -> stateChanged(state) }
    this.slot = slot

    val unitsControl = context.segmented(listOf("km", "mi"), if (units == TrailCard.Units.KM) 0 else 1, "devLoop.units") { index ->
      units = if (index == 0) TrailCard.Units.KM else TrailCard.Units.MI
      this.slot?.update(TrailCard.props(trailId = 1.0, units = units, colorScheme = scheme(requireContext())))
    }
    val untouched = context.label("Native state is untouched.", TypeStyle.CAPTION, R.color.nuib_host_deep).apply {
      contentDescription = "devLoop.untouched"
      visibility = View.GONE
    }
    this.untouched = untouched
    val native = context.column(8f).apply {
      addWrap(TagLabel(context, "native", Tone.HOST), 0f)
      add(context.labeledRow("Units", unitsControl), 8f)
      add(untouched, 4f)
    }
    val tag = context.label("", TypeStyle.CAPTION, R.color.nuib_muted).apply {
      typeface = Typeface.MONOSPACE
      contentDescription = "devLoop.reloadTag"
      visibility = View.GONE
    }
    this.tag = tag

    val content = context.column(16f,
      strip,
      bundleSource(context, conditions),
      context.plate(native, R.color.nuib_host_fill, R.color.nuib_host),
      slot,
    ).apply {
      add(tag, 4f)
      add(steps(context), 16f)
      add(context.upcoming("Connection state",
        "Not in the library today. This panel shows the source and the last load only.",
        "devLoop.upcoming.connection"), 16f)
    }
    render()
    return context.scrollingColumn(content).apply { contentDescription = "screen.devLoop" }
  }

  /** As designed: the source this build configured, the build, the last load, and Reload. */
  private fun bundleSource(context: Context, conditions: RunConditions): View {
    val embedded = conditions.bundleSource == RunConditions.BundleSource.EMBEDDED
    val lastLoad = context.label("", TypeStyle.NUMBER_SMALL).apply { contentDescription = "devLoop.lastLoad" }
    this.lastLoad = lastLoad
    val reload = context.button("Reload", ButtonStyle.PRIMARY, "devLoop.reload") { reload() }
    this.reload = reload
    val progress = CircularProgressIndicator(context).apply {
      isIndeterminate = true
      indicatorSize = context.dp(20f)
      visibility = View.GONE
      contentDescription = "devLoop.reloading"
    }
    this.progress = progress
    val command = context.label("bun run nuib dev android", TypeStyle.CAPTION, R.color.nuib_ink).apply {
      typeface = Typeface.MONOSPACE
      contentDescription = "devLoop.command"
    }
    val column = context.column(8f).apply {
      addWrap(context.row(8f, context.label("Bundle source", TypeStyle.HEADING),
        TagLabel(context, if (embedded) "embedded" else "dev server", Tone.LIB).apply { contentDescription = "devLoop.source" }), 0f)
      if (embedded) {
        add(context.label("This build reads the bundle packaged in the app. Reload restarts the runtime from that same " +
          "bundle; it cannot read new code.", TypeStyle.CALLOUT).apply { contentDescription = "devLoop.embeddedNote" }, 8f)
        add(context.label("To read from a dev server, run", TypeStyle.CAPTION, R.color.nuib_muted), 8f)
        add(command, 2f)
      }
      add(context.labeledRow("Build", context.label(ConditionsView.build(conditions), TypeStyle.NUMBER_SMALL).apply {
        contentDescription = "devLoop.build"
      }), 8f)
      add(context.labeledRow("Last load", lastLoad), 4f)
      addWrap(context.row(10f, reload, progress).apply { gravity = Gravity.CENTER_VERTICAL }, 8f)
    }
    return context.plate(column, R.color.nuib_paper, R.color.nuib_hairline)
  }

  /** The design steps, as instructions: what the developer does, not what the app observes. */
  private fun steps(context: Context): View = context.column(6f,
    context.label("How an edit reaches the app", TypeStyle.HEADING),
    context.label("Instructions, not live state.", TypeStyle.CAPTION, R.color.nuib_muted),
    context.label("1. In the React project, run bun run nuib dev android with the dev variant installed.", TypeStyle.CALLOUT),
    context.label("2. Edit a surface and save.", TypeStyle.CALLOUT),
    context.label("3. The change appears without rebuilding the native app. r in the server's terminal reloads.", TypeStyle.CALLOUT),
  ).apply { contentDescription = "devLoop.steps" }

  /** A second tap while reloading is ignored (the button is disabled too). */
  private fun reload() {
    if (phase == Phase.RELOADING) return
    phase = Phase.RELOADING
    leftLive = false
    render()
    // Post it, so the button shows its progress before the restart runs.
    view?.post {
      restartAt = SystemClock.elapsedRealtime()
      BrownfieldRuntime.restart()
    }
  }

  private fun stateChanged(state: SurfaceState) {
    if (phase != Phase.RELOADING || restartAt == 0L) return
    when (state) {
      SurfaceState.Live -> if (leftLive) {
        DevLoopStore.lastReloadMs = SystemClock.elapsedRealtime() - restartAt
        phase = Phase.UPDATED
        render()
      }
      is SurfaceState.Failed -> {
        phase = Phase.FAILED
        render()
      }
      else -> leftLive = true
    }
  }

  private fun render() {
    val reloading = phase == Phase.RELOADING
    reload?.isEnabled = !reloading
    reload?.text = if (reloading) "Reloading" else "Reload"
    progress?.visibility = if (reloading) View.VISIBLE else View.GONE
    lastLoad?.text = DevLoopStore.lastLoadAt?.let { DevLoopStore.timeOfDay(it) } ?: "not loaded yet"
    lastLoad?.contentDescription = "devLoop.lastLoad ${lastLoad?.text}"
    val ms = DevLoopStore.lastReloadMs
    tag?.visibility = if (phase == Phase.UPDATED || phase == Phase.RELOADING) View.VISIBLE else View.GONE
    tag?.text = when {
      reloading -> "reloading · last content kept"
      ms != null -> "reloaded in $ms ms · no rebuild"
      else -> ""
    }
    tag?.contentDescription = "devLoop.reloadTag ${tag?.text}"
    untouched?.visibility = if (phase == Phase.UPDATED) View.VISIBLE else View.GONE
  }

  /** The host's fallback after a failed load: "Could not load the bundle", the cause and Retry (which reloads). */
  private fun fallback(context: Context, failure: SurfaceFailure): View {
    val column = context.column(6f,
      context.label("Could not load the bundle", TypeStyle.HEADING, R.color.nuib_risk_deep),
      context.label("failed(${failure.cause.serialized})", TypeStyle.CAPTION, R.color.nuib_muted).apply {
        typeface = Typeface.MONOSPACE
        contentDescription = "devLoop.failedCause ${failure.cause.serialized}"
      },
    ).apply {
      addWrap(context.button("Retry", ButtonStyle.PRIMARY, "devLoop.retry") { reload() }, 6f)
    }
    return FrameLayout(context).apply {
      background = context.rounded(R.color.nuib_host_fill, R.color.nuib_host, 10f, 1.5f, dashed = true)
      contentDescription = "devLoop.fallback"
      val pad = context.dp(12f)
      setPadding(pad, pad, pad, pad)
      addView(column, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER_VERTICAL))
    }
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    outState.putString(KEY_UNITS, units.name)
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
    reload = null
    progress = null
    lastLoad = null
    tag = null
    untouched = null
  }

  private fun scheme(context: Context) = if (context.isDark) TrailCard.ColorScheme.DARK else TrailCard.ColorScheme.LIGHT

  companion object {
    private const val KEY_UNITS = "units"
  }
}
