package com.gamitolab.nuib.showcase

import android.content.Context
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import androidx.fragment.app.Fragment
import com.gamitolab.nuib.showcase.measure.ConditionsProbe
import com.gamitolab.nuib.showcase.measure.FrameRecorder
import com.gamitolab.nuib.showcase.measure.ConditionsView
import com.gamitolab.nuib.showcase.surfaces.CalloutTone
import com.gamitolab.nuib.showcase.surfaces.TagLabel
import com.gamitolab.nuib.showcase.surfaces.Tone
import com.gamitolab.nuib.showcase.surfaces.add
import com.gamitolab.nuib.showcase.surfaces.addWrap
import com.gamitolab.nuib.showcase.surfaces.callout
import com.gamitolab.nuib.showcase.surfaces.column
import com.gamitolab.nuib.showcase.surfaces.label
import com.gamitolab.nuib.showcase.surfaces.rounded
import com.gamitolab.nuib.showcase.surfaces.scrollingColumn

/**
 * About these numbers: how each number of the app is measured on Android, what the numbers are not, and the
 * conditions of this device now. Every line describes what the code does (`measure/`, `instruments/`, `CycleRunner`);
 * when the conditions are not representative, a callout names the real reasons and the conditions carry the stamp.
 */
class AboutNumbersFragment : Fragment(), TitledScreen {
  override val screenTitle: String get() = "About these numbers"

  private var column: LinearLayout? = null
  private var why: View? = null
  private var conditionsView: ConditionsView? = null

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    val conditions = ConditionsView(context, detail = true)
    val column = context.column(16f,
      context.label("Every number in this app is measured on this device, and this page says how.", TypeStyle.BODY),
      *SHEETS.map { context.metricSheet(it) }.toTypedArray(),
      context.callout("What these numbers are not", "A simulator is not a device, and Debug is not Release. With both lists " +
        "on screen the readouts are for the whole process. iOS and Android numbers are never compared. " +
        "The Nitro UI list is given each photo already decoded, as the native list decodes its own once: from a loader, a fast-scrolled row could show its text a frame before its photo.", CalloutTone.REACT).apply {
        contentDescription = "about.notes"
      },
      context.label("This device now", TypeStyle.HEADING),
    )
    column.add(conditions, 8f)
    this.column = column
    this.conditionsView = conditions
    return context.scrollingColumn(column).apply { contentDescription = "screen.about" }
  }

  /** The conditions can change while the app runs (Battery Saver, heat), so they are read each time the page shows. */
  override fun onResume() {
    super.onResume()
    val column = column ?: return
    val conditions = ConditionsProbe.current(requireActivity())
    conditionsView?.show(conditions)
    why?.let { column.removeView(it) }
    why = null
    if (!conditions.isRepresentative) {
      val made = requireContext().callout("Why results are stamped", ConditionsView.sentence(conditions), CalloutTone.RISK).apply {
        contentDescription = "about.why"
      }
      column.addView(made, 0, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
        bottomMargin = requireContext().dp(16f)
      })
      why = made
    }
  }

  override fun onDestroyView() {
    column = null
    why = null
    conditionsView = null
    super.onDestroyView()
  }

  /** One metric as the design draws it: a tab, a title, and What, Source, Unit and Sampling. */
  private class Sheet(val tab: String, val title: String, val what: String, val source: String, val unit: String, val sampling: String)

  private fun Context.metricSheet(sheet: Sheet): View {
    val lines = column(6f)
    listOf("What" to sheet.what, "Source" to sheet.source, "Unit" to sheet.unit, "Sampling" to sheet.sampling).forEach { (name, text) ->
      val mono = name == "Source" || name == "Unit"
      val row = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        addView(label(name, TypeStyle.CAPTION, R.color.nuib_muted), LinearLayout.LayoutParams(dp(72f), ViewGroup.LayoutParams.WRAP_CONTENT))
        addView(label(text, TypeStyle.CAPTION).apply {
          if (mono) {
            typeface = Typeface.MONOSPACE
            textSize = 12f
          }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(10f) })
      }
      lines.add(row, 6f)
    }
    return column(8f).apply {
      addWrap(TagLabel(context, sheet.tab, Tone.HOST))
      add(label(sheet.title, TypeStyle.HEADING), 8f)
      add(lines, 8f)
      background = rounded(R.color.nuib_paper, R.color.nuib_hairline, 14f, 1f)
      val pad = dp(16f)
      setPadding(pad, pad, pad, pad)
      contentDescription = "about.sheet.${sheet.tab}"
    }
  }

  private companion object {
    /** Which deadline this device uses: reported, because below API 31 it is a fallback. */
    fun deadlineSource(): String =
      if (FrameRecorder.usesDeadlineMetric) "This device reports DEADLINE (API ${Build.VERSION.SDK_INT})."
      else "This device is below API 31, so each frame's deadline is its own refresh period (fallback)."

    val SHEETS = listOf(
      Sheet(
        "frame interval", "Time between two frames",
        "The time between two rendered frames, from frame metrics that cover the UI and render threads. A frame is " +
          "late when its total duration is longer than its deadline, and it alone drops ceil((total duration − " +
          "deadline) / its refresh period) frames. The interval that ends at a late frame is late, never idle. An " +
          "interval is idle only when no frame was due in it: the app asked for no frame on those refreshes.",
        "FrameMetrics: VSYNC_TIMESTAMP for the interval, INTENDED_VSYNC_TIMESTAMP for whether a frame was due, " +
          "TOTAL_DURATION and DEADLINE per frame, on a background thread. Each frame's refresh period is the display's " +
          "refresh rate read when that frame's metrics arrive, so a change of rate mid-run is followed. " +
          "${deadlineSource()}",
        "ms, one decimal",
        "Every rendered frame while a readout or a solo run records: Android reports only frames that render, so a " +
          "still screen has almost none and drops nothing. Readouts, refreshed at 2 Hz, over the frames of the last " +
          "1,000 ms: frame rate counts them, dropped frames is the sum over them, the interval is the median with idle " +
          "gaps left out (the frame's intended vsync came more than (1 + the earlier frame's dropped frames) periods " +
          "plus half a period after the earlier frame). A scripted solo run asks for a frame on every refresh, so none " +
          "of its intervals is idle: one ending at a late frame is late, any other is kept, however long. A solo run " +
          "scrolled by hand uses the idle rule like the readouts. The summary, the chart line and its note use the same " +
          "rule: the line breaks only at idle gaps.",
      ),
      Sheet(
        "memory", "Footprint of the whole process",
        "One process, so never a number per list. A delta is the footprint 1,000 ms after an event minus the footprint " +
          "just before it.",
        "Debug.getMemoryInfo, totalPss, read off the main thread",
        "MB, one decimal (1 MB = 1,048,576 bytes)",
        "1 Hz while a readout is on screen, and once at each marked event. Android has no deterministic collection: a " +
          "delta is taken after a GC hint (Runtime.gc()).",
      ),
      Sheet(
        "show to first frame", "From request to first frame",
        "From the host asking for a surface (just before it creates the host) to the first frame after the surface is " +
          "live, with the boot stages inside. It is not first paint.",
        "elapsedRealtimeNanos, the stages of SurfaceTimings, first Choreographer frame callback after live",
        "ms, one decimal",
        "Cold: one sample per launch (the first surface, boot policy lazy); the last 10 launches are kept on this device " +
          "with their conditions and dropped when the build changes. Warm: one sample each time a surface mounts on a " +
          "ready runtime; the last 10 TrailCard samples are kept in memory for this session, not on disk. The chart " +
          "uses the median of each stage. On Android prepareBytecode is merged into evaluate.",
      ),
      Sheet(
        "cycles", "Mount and unmount, 20 times",
        "Give a GC hint and sample memory once before cycle 1 (the baseline). Then, each cycle: create a TrailCard host, " +
          "wait for live, wait 500 ms, close and remove it, ask the JavaScript engine to collect, wait 500 ms, give a " +
          "GC hint, then sample memory. Without the request, closed surfaces wait in memory until the engine collects " +
          "on its own. The runtime stays alive by design.",
        "totalPss after each cycle, after a JavaScript collection and a GC hint; hosts still live and host objects " +
          "still reachable (weak references)",
        "KB per cycle, least-squares slope over cycles 5 to 20",
        "20 cycles, one sample per cycle. A run is dropped when a host does not reach live within 10 s.",
      ),
    )
  }
}
