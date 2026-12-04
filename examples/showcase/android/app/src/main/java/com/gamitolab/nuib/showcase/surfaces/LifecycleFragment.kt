package com.gamitolab.nuib.showcase.surfaces

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.stack
import com.gamitolab.nuib.showcase.instruments.Format
import com.gamitolab.nuib.showcase.instruments.MemoryMath
import com.gamitolab.nuib.showcase.measure.ConditionsProbe
import com.gamitolab.nuib.showcase.measure.MemorySampler
import com.gamitolab.showcaseui.TrailCard
import com.gamitolab.showcaseui.TrailDetail
import java.lang.ref.WeakReference
import java.util.concurrent.Executors
import nitroui.brownfield.SurfaceHostView
import nitroui.brownfield.SurfaceState

/**
 * Proof that nothing stays alive after closing. The inspector lists the surfaces the app opened (from the
 * registry), with their state, whether the host object still exists, and how long each took to show. Memory is the
 * whole process (`totalPss`), sampled once per event off the main thread. "Run 20 cycles" runs [CycleRunner].
 */
class LifecycleFragment : CaseFragment() {
  override val screenTitle: String get() = "Lifecycle inspector"

  private class Views(
    val table: LinearLayout,
    val memoryValue: TextView,
    val memoryScope: TextView,
    val reachableValue: TextView,
    val reachable: View,
    val source: TextView,
    val controls: LinearLayout,
    val result: TextView,
    val tray: FrameLayout,
  )

  private var views: Views? = null
  private var slots: List<Pair<SurfaceTracker, SurfaceHostView>> = emptyList()
  private var runner: CycleRunner? = null
  private val handler = Handler(Looper.getMainLooper())
  private val sampler = Executors.newSingleThreadExecutor()
  private val observer = { refreshTable() }

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    val table = context.column(6f)
    val inspector = context.plate(context.column(8f).apply {
      addWrap(TagLabel(context, "inspector", Tone.MUTED, filled = false))
      add(table, 8f)
    }, R.color.nuib_paper, R.color.nuib_hairline)
    val memoryValue = context.label("No data yet", TypeStyle.NUMBER).apply { contentDescription = "lifecycle.memory" }
    val memoryScope = context.label("whole process", TypeStyle.CAPTION, R.color.nuib_muted)
    val memory = context.column(2f, context.label("Memory", TypeStyle.CAPTION, R.color.nuib_muted),
      context.row(4f, memoryValue, context.label("MB", TypeStyle.CAPTION, R.color.nuib_muted)).apply { gravity = Gravity.BOTTOM }, memoryScope)
    val reachableValue = context.label("", TypeStyle.NUMBER).apply { contentDescription = "lifecycle.reachable" }
    val reachable = context.column(2f, context.label("Host objects still reachable", TypeStyle.CAPTION, R.color.nuib_muted),
      context.row(4f, reachableValue, context.label("objects", TypeStyle.CAPTION, R.color.nuib_muted)).apply { gravity = Gravity.BOTTOM },
      context.label("weak references that are not cleared, after a GC hint", TypeStyle.CAPTION, R.color.nuib_muted)).apply {
      visibility = View.GONE
    }
    val source = context.label("No sample yet. Mount a surface to take the first one. Memory: totalPss, n = 1 sample per event.",
      TypeStyle.CAPTION, R.color.nuib_muted)
    val conditions = ConditionsProbe.current(requireActivity())
    val stamp = if (conditions.isRepresentative) "" else
      "\nNot representative: " + conditions.notRepresentativeReasons.joinToString(", ") { it.serialized }
    val conditionsLine = context.label(
      "${conditions.deviceModel} · ${conditions.osVersion} · ${conditions.buildConfiguration.serialized} · " +
        "${conditions.bundleSource.serialized} · ${conditions.refreshRateHz.toInt()} Hz$stamp",
      TypeStyle.MICRO, if (conditions.isRepresentative) R.color.nuib_muted else R.color.nuib_risk)
    val controls = context.column(8f)
    val result = context.label("", TypeStyle.MICRO).apply { contentDescription = "lifecycle.result" }
    // Hosts of "Mount two surfaces" and of the cycles mount here: attached to the window, with a size, out of sight.
    val tray = FrameLayout(context).apply {
      alpha = 0.01f
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    }
    views = Views(table, memoryValue, memoryScope, reachableValue, reachable, source, controls, result, tray)
    runner = CycleRunner(tray)

    val column = context.column(16f, StatStripView(context, "one runtime"), inspector, memory, reachable, source, conditionsLine, controls, result)
    column.add(tray, 16f)
    (tray.layoutParams as LinearLayout.LayoutParams).height = context.dp(160f)
    SurfaceRegistry.observe(observer)
    refreshTable()
    showControls()
    return context.scrollingColumn(column).apply { contentDescription = "screen.lifecycle" }
  }

  override fun onDestroyView() {
    SurfaceRegistry.removeObserver(observer)
    runner?.shutdown()
    runner = null
    handler.removeCallbacksAndMessages(null)
    closeAll()
    super.onDestroyView()
    views = null
  }

  override fun onDestroy() {
    sampler.shutdown()
    super.onDestroy()
  }

  private fun refreshTable() {
    val v = views ?: return
    val context = requireContext()
    v.table.removeAllViews()
    val records = SurfaceRegistry.all.takeLast(6)
    if (records.isEmpty()) {
      v.table.add(context.label("No surfaces mounted.", TypeStyle.CALLOUT, R.color.nuib_muted))
      return
    }
    v.table.add(context.row(12f, context.label("Surface · state", TypeStyle.MICRO, R.color.nuib_muted)).apply {
      addSpacer()
      add(context.label("Host object", TypeStyle.MICRO, R.color.nuib_muted), 12f)
      add(context.label("Mounted in", TypeStyle.MICRO, R.color.nuib_muted), 12f)
    }, 6f)
    for (record in records) {
      val tag = SurfaceTagView(context, record.name).apply { show(record.state, null) }
      val host = record.host
      val hostText = when {
        host == null -> "released"
        record.state == SurfaceState.Closed -> "held"
        else -> "alive"
      }
      val mounted = record.showMs?.let { "${Format.oneDecimal(it)} ms" } ?: "–"
      val row = context.row(12f, tag).apply {
        addSpacer()
        add(context.label(hostText, TypeStyle.MICRO), 12f)
        add(context.label(mounted, TypeStyle.MICRO, if (host == null) R.color.nuib_muted else R.color.nuib_ink), 12f)
        contentDescription = "lifecycle.row"
      }
      v.table.add(row, 6f)
    }
  }

  private fun showControls() {
    val v = views ?: return
    val context = requireContext()
    v.controls.removeAllViews()
    if (slots.isEmpty()) {
      v.controls.addWrap(context.button("Mount two surfaces", ButtonStyle.GHOST, "lifecycle.mountTwo") { mountTwo() })
      v.controls.add(context.button("Run 20 cycles", ButtonStyle.PRIMARY, "lifecycle.run") { runCycles() }, 8f)
      // The long check (100 cycles): is the footprint flat after the first few? Not kept for the chart.
      v.controls.addWrap(context.button("Run 100 cycles (long check)", ButtonStyle.GHOST, "lifecycle.run100") { runLongCheck() }, 4f)
      // The memory chart reads the same store: the last run of either screen.
      v.controls.addWrap(context.button("Open the memory chart", ButtonStyle.GHOST, "lifecycle.openChart") {
        stack?.push(com.gamitolab.nuib.showcase.charts.ChartsFragment.newInstance(com.gamitolab.nuib.showcase.charts.ChartsFragment.Chart.MEMORY))
      }, 4f)
    } else {
      v.controls.addWrap(context.button("Close both", ButtonStyle.GHOST, "lifecycle.closeBoth") { closeBoth() })
    }
  }

  /** Samples `totalPss` off the main thread and hands the bytes back on the main thread. */
  private fun sampleMemory(then: (Long) -> Unit) {
    sampler.execute {
      val bytes = MemorySampler.totalPssBytes()
      handler.post { if (views != null) then(bytes) }
    }
  }

  private fun mountTwo() {
    val v = views ?: return
    val context = requireContext()
    val card = SurfaceTracker("TrailCard")
    card.willCreateHost()
    val cardHost = TrailCard.view(context, trailId = 1.0, units = TrailCard.Units.KM)
    card.attach(cardHost) { cardHost.listener = it }
    val detail = SurfaceTracker("TrailDetail")
    detail.willCreateHost()
    val detailHost = TrailDetail.view(context, trailId = 1.0)
    detail.attach(detailHost) { detailHost.listener = it }
    slots = listOf(card to cardHost, detail to detailHost)
    listOf(cardHost, detailHost).forEachIndexed { index, host ->
      host.id = View.generateViewId()
      host.isSaveEnabled = false
      v.tray.addView(host, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, context.dp(80f)).apply {
        topMargin = index * context.dp(80f)
      })
    }
    v.reachable.visibility = View.GONE
    var pending = 2
    for ((tracker, _) in slots) {
      tracker.onState = { state ->
        if (state == SurfaceState.Live) {
          pending -= 1
          if (pending == 0) sampleMemory { bytes -> showMemory(bytes, "whole process") }
        }
      }
    }
    showControls()
  }

  private fun showMemory(bytes: Long, scope: String) {
    val v = views ?: return
    v.memoryValue.text = Format.oneDecimal(MemoryMath.megabytes(bytes.toDouble()))
    v.memoryScope.text = scope
    v.source.text = "Memory: totalPss, n = 1 sample per event."
  }

  private fun closeBoth() {
    val weakHosts = slots.map { WeakReference(it.second) }
    setControlsEnabled(false)
    sampleMemory { before ->
      closeAll()
      showControls()
      handler.postDelayed({
        Runtime.getRuntime().gc()
        SurfaceRegistry.sweep()
        sampleMemory { after ->
          val v = views ?: return@sampleMemory
          val delta = MemoryMath.deltaMB(before.toDouble(), after.toDouble())
          showMemory(after, "delta ${if (delta >= 0) "+" else ""}${Format.oneDecimal(delta)} MB, whole process")
          v.reachableValue.text = weakHosts.count { it.get() != null }.toString()
          v.reachable.visibility = View.VISIBLE
          v.controls.add(requireContext().callout("Note", "The runtime stays alive by design. Run 20 cycles to see the trend."))
        }
      }, 1000)
    }
  }

  private fun closeAll() {
    val tray = views?.tray
    for ((_, host) in slots) {
      host.close()
      tray?.removeView(host)
    }
    slots = emptyList()
    SurfaceRegistry.sweep()
  }

  private fun runCycles() {
    val v = views ?: return
    val runner = runner ?: return
    if (runner.isRunning) return
    setControlsEnabled(false)
    v.memoryValue.text = "Measuring"
    v.memoryScope.text = "whole process"
    v.result.text = "Measuring · cycle 0 of 20"
    runner.run(20, progress = { index -> views?.result?.text = "Measuring · cycle $index of 20" }) { cycles ->
      val v2 = views ?: return@run
      setControlsEnabled(true)
      val first = cycles?.firstOrNull()
      val last = cycles?.lastOrNull()
      if (cycles == null || first == null || last == null) {
        v2.result.text = "Run discarded: a host did not reach live within 10 s."
        v2.memoryValue.text = "No data yet"
        return@run
      }
      val slope = MemoryMath.slopeKBPerCycle(cycles.map { it.pssBytes.toDouble() })
      v2.memoryValue.text = Format.oneDecimal(MemoryMath.megabytes(last.pssBytes.toDouble()))
      v2.memoryScope.text = "after cycle 20, whole process"
      v2.reachableValue.text = last.reachableHosts.toString()
      v2.reachable.visibility = View.VISIBLE
      v2.result.text = """
        Slope across cycles 5 to 20: ${slope?.let { Format.oneDecimal(it) } ?: "–"} KB per cycle (least squares)
        totalPss after cycle 1: ${Format.oneDecimal(MemoryMath.megabytes(first.pssBytes.toDouble()))} MB · after cycle 20: ${Format.oneDecimal(MemoryMath.megabytes(last.pssBytes.toDouble()))} MB
        Hosts live after the last cycle: ${last.liveHosts} · host objects still reachable after a GC hint: ${last.reachableHosts}
        n = ${cycles.size} cycles · the runtime stays alive by design
      """.trimIndent()
    }
  }

  private fun runLongCheck() {
    val v = views ?: return
    val runner = runner ?: return
    if (runner.isRunning) return
    val count = 100
    setControlsEnabled(false)
    v.memoryValue.text = "Measuring"
    v.memoryScope.text = "whole process"
    v.result.text = "Measuring · cycle 0 of $count"
    runner.run(count, keep = false, progress = { index -> views?.result?.text = "Measuring · cycle $index of $count" }) { cycles ->
      val v2 = views ?: return@run
      setControlsEnabled(true)
      val last = cycles?.lastOrNull()
      if (cycles == null || cycles.size != count || last == null) {
        v2.result.text = "Run discarded: a host did not reach live within 10 s."
        v2.memoryValue.text = "No data yet"
        return@run
      }
      val pss = cycles.map { it.pssBytes.toDouble() }
      val early = MemoryMath.slopeKBPerCycle(pss, first = 5, last = 20)
      val late = MemoryMath.slopeKBPerCycle(pss, first = 21, last = count)
      fun mb(cycle: Int) = Format.oneDecimal(MemoryMath.megabytes(pss[cycle - 1]))
      v2.memoryValue.text = mb(count)
      v2.memoryScope.text = "after cycle $count, whole process"
      v2.reachableValue.text = last.reachableHosts.toString()
      v2.reachable.visibility = View.VISIBLE
      v2.result.text = """
        Long check, $count cycles (not kept for the chart)
        Slope across cycles 5 to 20: ${early?.let { Format.oneDecimal(it) } ?: "–"} KB per cycle · 21 to $count: ${late?.let { Format.oneDecimal(it) } ?: "–"} KB per cycle (least squares)
        totalPss after cycle 1: ${mb(1)} MB · 5: ${mb(5)} MB · 20: ${mb(20)} MB · $count: ${mb(count)} MB
        Hosts live after the last cycle: ${last.liveHosts} · host objects still reachable after a GC hint: ${last.reachableHosts}
      """.trimIndent()
    }
  }

  private fun setControlsEnabled(enabled: Boolean) {
    val controls = views?.controls ?: return
    for (index in 0 until controls.childCount) controls.getChildAt(index).isEnabled = enabled
  }
}
