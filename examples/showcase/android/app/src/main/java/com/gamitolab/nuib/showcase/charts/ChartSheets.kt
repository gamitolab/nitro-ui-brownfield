package com.gamitolab.nuib.showcase.charts

import android.content.Context
import android.graphics.Typeface
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.compare.SoloRunStore
import com.gamitolab.nuib.showcase.compare.percentileTable
import com.gamitolab.nuib.showcase.compare.thousands
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.instruments.Format
import com.gamitolab.nuib.showcase.instruments.FrameDeadline
import com.gamitolab.nuib.showcase.instruments.FrameSeries
import com.gamitolab.nuib.showcase.instruments.MemoryMath
import com.gamitolab.nuib.showcase.instruments.RunConditions
import com.gamitolab.nuib.showcase.instruments.ShowTime
import com.gamitolab.nuib.showcase.instruments.cycleDeltasMB
import com.gamitolab.nuib.showcase.instruments.sameStampAsLast
import com.gamitolab.nuib.showcase.measure.ColdSampleStore
import com.gamitolab.nuib.showcase.measure.ConditionsProbe
import com.gamitolab.nuib.showcase.measure.ConditionsView
import com.gamitolab.nuib.showcase.measure.CycleStore
import com.gamitolab.nuib.showcase.measure.WarmSampleStore
import com.gamitolab.nuib.showcase.measure.findActivity
import com.gamitolab.nuib.showcase.surfaces.ButtonStyle
import com.gamitolab.nuib.showcase.surfaces.CycleRunner
import com.gamitolab.nuib.showcase.surfaces.WarmRunner
import com.gamitolab.nuib.showcase.surfaces.add
import com.gamitolab.nuib.showcase.surfaces.addWrap
import com.gamitolab.nuib.showcase.surfaces.button
import com.gamitolab.nuib.showcase.surfaces.column
import com.gamitolab.nuib.showcase.surfaces.label
import com.gamitolab.nuib.showcase.surfaces.rounded
import com.gamitolab.nuib.showcase.surfaces.row

/**
 * One chart sheet of the Charts tab: the plate (tab, head, chart or table), the caption under it and, unless the screen draws one
 * strip for all sheets, the compact conditions of the set it shows. It reads its store when it is attached and again on
 * every change of that store; it never draws while a run records.
 *
 * Not representative: a stamped result is shown with the stamp in the head and the
 * risk-toned plate, and its table stays available; a chart draws one set, all with the same stamp.
 */
internal abstract class ChartSheet(
  context: Context,
  val key: String,
  tab: String,
  protected val wide: Boolean,
  showConditions: Boolean,
) : LinearLayout(context) {
  /** Opens "About these numbers". */
  var onAbout: () -> Unit = {}

  var table = false
    set(value) {
      field = value
      render()
    }

  protected val head = ChartHeadView(context, key) { table = !table }
  protected val body = context.column(8f)
  protected val caption = ChartCaptionView(context, key) { onAbout() }
  private val plateContent = context.column(6f, head, body)
  protected val plate = context.chartPlate(tab, plateContent)
  private val conditionsView = if (showConditions) ConditionsView(context, detail = false) else null

  /** The conditions of the set on screen; null when there is none (the strip then shows this device now). */
  var shownConditions: RunConditions? = null
    protected set

  private val observer: () -> Unit = { if (isAttachedToWindow) render() }

  init {
    orientation = VERTICAL
    add(plate, 0f)
    add(caption, 8f)
    conditionsView?.let { add(it, 8f) }
  }

  /** Adds a view inside the plate under the body (a tray that must stay attached while it hosts a surface). */
  protected fun addUnderBody(view: View, heightDp: Float) {
    plateContent.addView(view, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, context.dp(heightDp)).apply { topMargin = context.dp(8f) })
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    observe(observer)
    render()
  }

  override fun onDetachedFromWindow() {
    stopObserving(observer)
    stopRuns()
    super.onDetachedFromWindow()
  }

  protected abstract fun observe(block: () -> Unit)

  protected abstract fun stopObserving(block: () -> Unit)

  /** Ends a run this sheet started (its tray leaves the window). */
  protected open fun stopRuns() {}

  /** Rebuilds the body from the stores. */
  fun render() {
    body.removeAllViews()
    shownConditions = null
    draw()
    val stamped = shownConditions?.stamped == true
    plate.tone(stamped)
    conditionsView?.let { view ->
      val conditions = shownConditions ?: context.findActivity()?.let { ConditionsProbe.current(it) }
      conditions?.let(view::show)
    }
  }

  protected abstract fun draw()

  /** Takes a chart view out of the layout it was in at the last render, so it can be placed again. */
  protected fun <T : View> T.detached(): T {
    (parent as? ViewGroup)?.removeView(this)
    return this
  }

  protected fun describe(state: String) {
    contentDescription = "charts.$key.$state"
  }
}

/** Frame interval: run 2 of 3 of each side from [SoloRunStore], or no-data, or measuring while runs record. */
internal class FrameIntervalSheet(context: Context, wide: Boolean, showConditions: Boolean, private val onSolo: () -> Unit) :
  ChartSheet(context, "frame", "frame interval", wide, showConditions) {

  private val chart = IntervalChartView(context)

  override fun observe(block: () -> Unit) = SoloRunStore.observe(block)

  override fun stopObserving(block: () -> Unit) = SoloRunStore.removeObserver(block)

  override fun draw() {
    val running = SoloRunStore.runInProgress
    val series = SoloRunStore.last
    val measures = "Frame interval of the UI thread during a scripted scroll"
    val source = "FrameMetrics VSYNC timestamps"
    if (running != null) {
      describe("measuring")
      head.show("Solo runs, recording", stamped = false, table = false, toggleEnabled = false)
      val side = if (running % 2 == 1) SoloRunStore.Side.NATIVE else SoloRunStore.Side.REACT
      body.add(MeasuringView(context, key).apply {
        show("Run $running of 6 in progress", (running - 1) / 6.0, "${side.title} · run $running of 6",
          "Recording frame interval and memory. Do not touch the list. Nothing is drawn until the runs end.")
      }, 0f)
      caption.show(measures, "ms", source, "recording, no partial numbers")
      return
    }
    if (series == null) {
      describe("noData")
      head.show("No runs yet", stamped = false, table = false, toggleEnabled = false)
      chart.clear()
      body.add(chart.detached(), 0f)
      chart.layoutParams = (chart.layoutParams as LayoutParams).apply { height = context.dp(160f) }
      body.add(context.emptyMeasure("No runs yet. Solo runs record this.", "Start solo runs", "charts.frame.startSolo") { onSolo() }, 4f)
      caption.show(measures, "ms", source, "n = 0 runs recorded")
      return
    }
    val nativeRuns = series.runs(SoloRunStore.Side.NATIVE)
    val reactRuns = series.runs(SoloRunStore.Side.REACT)
    val index = FrameSeries.middleRunIndex(minOf(nativeRuns.size, reactRuns.size)) ?: 0
    val native = nativeRuns.getOrNull(index)
    val react = reactRuns.getOrNull(index)
    val runLabel = "run ${index + 1} of ${nativeRuns.size}"
    shownConditions = series.conditions
    val stamped = series.conditions.stamped
    head.show("Run ${index + 1} of ${nativeRuns.size} · ${series.settings.runLengthS} s scroll", stamped, table, toggleEnabled = true)
    val nativeFrames = native?.summary?.frames ?: 0
    val reactFrames = react?.summary?.frames ?: 0
    val frames = if (nativeFrames == reactFrames) thousands(nativeFrames) else "${thousands(nativeFrames)} native, ${thousands(reactFrames)} Nitro UI"
    caption.show(measures, "ms", source, "n = $frames frames per side, $runLabel")
    val pooledNative = series.pooled(SoloRunStore.Side.NATIVE)
    val pooledReact = series.pooled(SoloRunStore.Side.REACT)
    if (table) {
      describe(if (stamped) "table.notRepresentative" else "table")
      body.add(context.percentileTable(pooledNative, pooledReact), 0f)
      body.add(context.plainTable("charts.frame.counts", listOf("", "Native list", "Nitro UI list"), listOf(
        listOf("Frames", thousands(pooledNative.frames), thousands(pooledReact.frames)),
        listOf("Runs", "${nativeRuns.size} per side", "${reactRuns.size} per side"),
      )), 8f)
      body.add(context.label("Percentiles in ms over the ${nativeRuns.size} runs of each side, the numbers of the solo run " +
        "result. Dropped: frames late against their deadline, of the frames recorded.", TypeStyle.CAPTION, R.color.nuib_muted), 6f)
      return
    }
    describe(if (stamped) "result.notRepresentative" else "result")
    // The summary's rule: the line breaks only at intervals in which no frame was due.
    fun line(run: SoloRunStore.Run?) =
      run?.let { FrameSeries.segments(it.frames.vsyncMs, it.frames.totalsMs, it.frames.deadlinesMs, it.frames.periodsMs, it.frames.intendedMs, it.framesDue) }
    val nativeLine = line(native)
    val reactLine = line(react)
    val period = native?.frames?.periodsMs?.firstOrNull() ?: react?.frames?.periodsMs?.firstOrNull()
    chart.show(nativeLine, reactLine, period, series.settings.runLengthS.toDouble())
    chart.contentDescription = "charts.frame.chart $runLabel · native ${describeLine(nativeLine)} · Nitro UI ${describeLine(reactLine)}"
    val summary = summaryTable(pooledNative, pooledReact)
    val gaps = (nativeLine?.gaps ?: 0) + (reactLine?.gaps ?: 0)
    val scripted = listOfNotNull(native, react).let { runs -> runs.isNotEmpty() && runs.all { it.framesDue } }
    val gapNote = context.label(
      if (scripted) "A scripted scroll asks for a frame on every refresh, so a frame was due on every refresh and no " +
        "interval is left out; long ones count, late ones included."
      else if (gaps > 0) "Breaks in a line are idle gaps: no frame was due ($gaps in these two runs, left out of the summary too)."
      else "No idle gaps in these two runs: a frame was due in every interval, late ones included.",
      TypeStyle.CAPTION, R.color.nuib_muted).apply { contentDescription = "charts.frame.gapNote $gaps" }
    body.add(legend(), 0f)
    if (wide) {
      val row = LinearLayout(context).apply { orientation = HORIZONTAL }
      row.addView(chart.detached(), LayoutParams(0, context.dp(170f), 2f))
      row.addView(summary, LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = context.dp(16f) })
      body.add(row, 4f)
    } else {
      body.add(chart.detached(), 4f)
      chart.layoutParams = (chart.layoutParams as LayoutParams).apply { height = context.dp(170f) }
      body.add(summary, 8f)
    }
    body.add(gapNote, 4f)
  }

  private fun describeLine(line: FrameSeries.Line?): String {
    val points = line?.points ?: return "none"
    val max = points.maxOfOrNull { it.intervalMs }
    return "${points.size} intervals, ${line.gaps} gaps, max ${max?.let(Format::oneDecimal) ?: "–"} ms"
  }

  /** Summary: p50, p90, p99, max and dropped per side, pooled over the side's runs. */
  private fun summaryTable(native: FrameDeadline.Summary, react: FrameDeadline.Summary): View {
    fun row(name: String, summary: FrameDeadline.Summary) = listOf(name,
      summary.p50Ms?.let(Format::oneDecimal) ?: "–", summary.p90Ms?.let(Format::oneDecimal) ?: "–",
      summary.p99Ms?.let(Format::oneDecimal) ?: "–", summary.maxMs?.let(Format::oneDecimal) ?: "–",
      "${thousands(summary.droppedFrames)} of ${thousands(summary.frames)}")
    return context.plainTable("charts.frame.summary", listOf("ms", "p50", "p90", "p99", "max", "dropped"),
      listOf(row("Native list", native), row("Nitro UI list", react)), firstWidthDp = 76f)
  }

  /** The legend: a host-blue line for the native list, an amber line with a dot for the Nitro UI list. */
  private fun legend(): View {
    fun swatch(colorRes: Int, dot: Boolean) = FrameLayout(context).apply {
      addView(View(context).apply { background = context.rounded(colorRes, null, 1f) },
        FrameLayout.LayoutParams(context.dp(14f), context.dp(2f), android.view.Gravity.CENTER))
      if (dot) addView(View(context).apply { background = context.rounded(colorRes, null, 4f) },
        FrameLayout.LayoutParams(context.dp(8f), context.dp(8f), android.view.Gravity.CENTER))
    }
    return context.row(8f,
      swatch(R.color.nuib_host, dot = false), context.label("Native list", TypeStyle.CAPTION),
      swatch(R.color.nuib_react, dot = true), context.label("Nitro UI list", TypeStyle.CAPTION),
    ).apply { contentDescription = "charts.frame.legend" }
  }
}

/** Memory across cycles: the last run in [CycleStore] (this screen's or the lifecycle inspector's). */
internal class MemorySheet(context: Context, wide: Boolean, showConditions: Boolean) :
  ChartSheet(context, "memory", "memory across cycles", wide, showConditions) {

  private val chart = CycleChartView(context)
  private val tray = FrameLayout(context).apply {
    visibility = View.GONE
    // The hosts mount here: attached to the window and sized, kept out of sight as in the lifecycle inspector.
    alpha = 0.01f
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    contentDescription = "charts.memory.tray"
  }
  private val runner = CycleRunner(tray)

  init {
    addUnderBody(tray, 96f)
  }

  override fun observe(block: () -> Unit) = CycleStore.observe(block)

  override fun stopObserving(block: () -> Unit) = CycleStore.removeObserver(block)

  /** A sheet is used once (a new one is made when the chart changes or the screen is made again). */
  override fun stopRuns() {
    runner.shutdown()
  }

  private fun start() {
    if (CycleStore.progress != null) return
    runner.run(20, progress = {}) { render() }
  }

  override fun draw() {
    val progress = CycleStore.progress
    val result = CycleStore.last
    val measures = "Memory after each close"
    val source = "Debug.getMemoryInfo, totalPss"
    tray.visibility = if (runner.isRunning) View.VISIBLE else View.GONE
    if (progress != null) {
      describe("measuring")
      head.show("${progress.total} cycles, recording", stamped = false, table = false, toggleEnabled = false)
      body.add(MeasuringView(context, key).apply {
        show("Cycle ${progress.cycle} of ${progress.total}", (progress.cycle - 1) / progress.total.toDouble(),
          "${progress.cycle} of ${progress.total} cycles · whole process",
          "Recording memory after each close. Nothing is drawn until the ${progress.total} cycles end." +
            if (runner.isRunning) "" else " The lifecycle inspector is running them.",
          CycleStore.Phase.entries.map { it.title }, progress.phase.title)
      }, 0f)
      caption.show(measures, "MB", source, "recording, no partial numbers")
      return
    }
    if (result == null || result.cycles.isEmpty()) {
      describe("noData")
      head.show("No cycles yet", stamped = false, table = false, toggleEnabled = false)
      body.add(context.emptyMeasure("Mount and close a surface 20 times to see whether memory comes back.", "Run 20 cycles",
        "charts.memory.run") { start() }, 0f)
      caption.show(measures, "MB", source, "n = 0 cycles recorded")
      return
    }
    shownConditions = result.conditions
    val stamped = result.conditions.stamped
    val cycles = result.cycles
    head.show("${cycles.size} mount-close cycles", stamped, table, toggleEnabled = true)
    caption.show(measures, "MB", source, "n = ${cycles.size} cycles · whole process")
    val footprints = cycles.map { it.pssBytes.toDouble() }
    val baselineMB = result.baselineBytes?.let { MemoryMath.megabytes(it.toDouble()) }
    if (table) {
      describe(if (stamped) "table.notRepresentative" else "table")
      val deltas = result.baselineBytes?.let { MemoryMath.cycleDeltasMB(it.toDouble(), footprints) }
      val rows = cycles.mapIndexed { index, cycle ->
        listOf("${index + 1}", Format.oneDecimal(MemoryMath.megabytes(cycle.pssBytes.toDouble())),
          deltas?.getOrNull(index)?.let(::signed) ?: "–", "${cycle.liveHosts}", "${cycle.reachableHosts}")
      }
      body.add(context.plainTable("charts.memory", listOf("Cycle", "Memory, MB", "Delta, MB", "Live surfaces", "Host objects"), rows, 48f), 0f)
      body.add(context.label("Memory after each close, whole process, one decimal. Delta: from the cycle before; cycle 1 " +
        "from the footprint before it (${baselineMB?.let(Format::oneDecimal) ?: "–"} MB). Host objects are checked after a GC hint.",
        TypeStyle.CAPTION, R.color.nuib_muted), 6f)
      return
    }
    describe(if (stamped) "result.notRepresentative" else "result")
    val valuesMB = footprints.map(MemoryMath::megabytes)
    chart.show(baselineMB, valuesMB)
    val slope = MemoryMath.slopeKBPerCycle(footprints)
    val last = cycles.last()
    chart.contentDescription = "charts.memory.chart baseline ${baselineMB?.let(Format::oneDecimal) ?: "–"} MB · " +
      "after cycle ${cycles.size} ${Format.oneDecimal(valuesMB.last())} MB · slope ${slope?.let(Format::oneDecimal) ?: "–"} KB per cycle"
    val stats = context.column(6f,
      stat("Live surfaces after the last close", "${last.liveHosts}", "surfaces", "liveSurfaces"),
      stat("Host objects still reachable, after a GC hint", "${last.reachableHosts}", "objects", "reachable"),
      stat("Slope, cycles 5 to 20", slope?.let(Format::oneDecimal) ?: "–", "KB per cycle", "slope"),
      context.label("After cycle ${cycles.size} · whole process. The runtime stays alive by design.", TypeStyle.CAPTION, R.color.nuib_muted),
    )
    if (wide) {
      val row = LinearLayout(context).apply { orientation = HORIZONTAL }
      row.addView(chart.detached(), LayoutParams(0, context.dp(150f), 3f))
      row.addView(stats, LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 2f).apply { marginStart = context.dp(12f) })
      body.add(row, 0f)
    } else {
      body.add(chart.detached(), 0f)
      chart.layoutParams = (chart.layoutParams as LayoutParams).apply { height = context.dp(160f) }
      body.add(stats, 10f)
    }
    body.addWrap(context.button("Run 20 cycles again", ButtonStyle.GHOST, "charts.memory.runAgain") { start() }, 4f)
  }

  /** One line of the design: what it is, the number, its unit. No pass or fail colour. */
  private fun stat(name: String, value: String, unit: String, id: String): View {
    val line = context.row(6f, context.label(value, TypeStyle.NUMBER_SMALL), context.label(unit, TypeStyle.CAPTION, R.color.nuib_muted))
    return context.column(0f, context.label(name, TypeStyle.CAPTION, R.color.nuib_muted), line).apply {
      contentDescription = "charts.memory.$id $value $unit"
    }
  }

  private fun signed(value: Double): String = if (value > 0 && Format.oneDecimal(value) != "0.0") "+${Format.oneDecimal(value)}" else Format.oneDecimal(value)
}

/**
 * Show to first frame: the cold samples on disk ([ColdSampleStore], last 10 launches of this build) and the warm
 * samples of this process ([WarmSampleStore]), one set with one stamp. The cold bar needs 10 launches; until then it is
 * a dashed track saying how many are in.
 */
internal class FirstFrameSheet(context: Context, wide: Boolean, showConditions: Boolean) :
  ChartSheet(context, "firstFrame", "show to first frame", wide, showConditions) {

  private val bars = StageBarsView(context)
  private val tray = FrameLayout(context).apply {
    visibility = View.GONE
    // The hosts mount here: attached to the window and sized, kept out of sight as in the lifecycle inspector.
    alpha = 0.01f
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    contentDescription = "charts.firstFrame.tray"
  }
  private val runner = WarmRunner(tray)

  init {
    addUnderBody(tray, 120f)
  }

  override fun observe(block: () -> Unit) = WarmSampleStore.observe(block)

  override fun stopObserving(block: () -> Unit) = WarmSampleStore.removeObserver(block)

  override fun stopRuns() = runner.cancel()

  private fun record() {
    if (!runner.isRunning) runner.run { render() }
  }

  private sealed interface Entry {
    val conditions: RunConditions
    val sample: ShowTime.Sample

    class Cold(val cold: ShowTime.ColdSample) : Entry {
      override val conditions get() = cold.conditions
      override val sample get() = cold.sample
    }

    class Warm(val warm: WarmSampleStore.Entry) : Entry {
      override val conditions get() = warm.conditions
      override val sample get() = warm.sample
    }
  }

  override fun draw() {
    val measures = "Show to first frame after live"
    val source = "SurfaceTimings and Choreographer"
    tray.visibility = if (runner.isRunning) View.VISIBLE else View.GONE
    val recording = WarmSampleStore.recording
    if (recording != null) {
      describe("measuring")
      head.show("Warm samples, recording", stamped = false, table = false, toggleEnabled = false)
      body.add(MeasuringView(context, key).apply {
        show("Warm sample $recording of ${WarmSampleStore.CAPACITY}", (recording - 1) / WarmSampleStore.CAPACITY.toDouble(),
          "TrailCard · mount and close with the runtime ready",
          "Recording the time from asking for the surface to the first frame after live. Nothing is drawn until the samples end.")
      }, 0f)
      caption.show(measures, "ms", source, "recording, no partial numbers")
      return
    }
    // One set: cold launches first, then this process's warm samples (the most recent); the stamp of the latest wins.
    val cold = context.findActivity()?.let { ColdSampleStore.load(it).samples }.orEmpty()
    val all: List<Entry> = cold.map(Entry::Cold) + WarmSampleStore.entries.map(Entry::Warm)
    val kept = RunConditions.sameStampAsLast(all) { it.conditions }
    val coldKept = kept.filterIsInstance<Entry.Cold>().map { it.sample }
    val warmKept = kept.filterIsInstance<Entry.Warm>().map { it.sample }
    if (coldKept.isEmpty() && warmKept.isEmpty()) {
      describe("noData")
      head.show("Nothing recorded", stamped = false, table = false, toggleEnabled = false)
      body.add(context.emptyMeasure("Open a surface to record a warm sample. Cold needs a fresh launch.", "Record 10 warm samples",
        "charts.firstFrame.record") { record() }, 0f)
      caption.show(measures, "ms", source, "n = 0 samples recorded")
      return
    }
    shownConditions = kept.last().conditions
    val stamped = shownConditions?.stamped == true
    val capacity = ShowTime.ColdLog.CAPACITY
    val coldReady = coldKept.size >= capacity
    val coldBreakdown = if (coldReady) ShowTime.Breakdown.of(coldKept) else null
    val warmBreakdown = if (warmKept.isNotEmpty()) ShowTime.Breakdown.of(warmKept) else null
    val state = if (coldReady) "result" else "warmOnly"
    head.show(if (coldReady) "Cold and warm medians" else "Warm recorded, cold pending", stamped, table, toggleEnabled = true)
    val coldSample = if (coldReady) "cold n = ${coldKept.size} launches" else "cold ${coldKept.size} of $capacity launches"
    caption.show(measures, "ms", source, "$coldSample · warm n = ${warmKept.size}")
    if (table) {
      describe("table${if (stamped) ".notRepresentative" else ""}")
      // The cold column shows what is in, even before 10 launches; the chart waits for 10.
      val coldAll = if (coldKept.isNotEmpty()) ShowTime.Breakdown.of(coldKept) else null
      val segments = ShowTime.Segment.entries.filter { coldAll?.medianMs(it) != null || warmBreakdown?.medianMs(it) != null }
      fun ms(value: Double?) = value?.let(Format::oneDecimal) ?: "–"
      val rows = segments.map { listOf(segmentName(it), ms(coldAll?.medianMs(it)), ms(warmBreakdown?.medianMs(it))) } + listOf(
        listOf("Total, median", ms(coldAll?.totalMedianMs), ms(warmBreakdown?.totalMedianMs)),
        listOf("Fastest sample", ms(coldAll?.fastestMs), ms(warmBreakdown?.fastestMs)),
        listOf("Slowest sample", ms(coldAll?.slowestMs), ms(warmBreakdown?.slowestMs)),
        listOf("Samples", "${coldKept.size} launches", "${warmKept.size}"),
      )
      body.add(context.plainTable("charts.firstFrame", listOf("Stage, ms", "Cold median", "Warm median"), rows, 120f), 0f)
      body.add(context.label("A warm surface has no createHermes, prepareBytecode or evaluate: the runtime is already ready. " +
        "A stage merged into another (Android's prepareBytecode) has no duration of its own and shows –. Other: time to live " +
        "that no stage covers (host creation, scheduling).", TypeStyle.CAPTION, R.color.nuib_muted), 6f)
      return
    }
    describe("$state${if (stamped) ".notRepresentative" else ""}")
    bars.show(listOf(
      StageBarsView.Bar("Cold", coldBreakdown, if (coldReady) coldKept.map { it.totalMs } else emptyList(),
        if (coldReady) null else "Cold: ${coldKept.size} of $capacity launches recorded."),
      StageBarsView.Bar("Warm", warmBreakdown, warmKept.map { it.totalMs }, if (warmBreakdown == null) "Warm: no samples yet." else null),
    ))
    bars.contentDescription = "charts.firstFrame.bars cold ${coldBreakdown?.totalMedianMs?.let(Format::oneDecimal) ?: "pending ${coldKept.size} of $capacity"} · " +
      "warm ${warmBreakdown?.totalMedianMs?.let(Format::oneDecimal) ?: "none"} ms median"
    body.add(bars.detached(), 0f)
    bars.layoutParams = (bars.layoutParams as LayoutParams).apply { height = context.dp(120f) }
    body.add(stageLegend(coldBreakdown, warmBreakdown), 8f)
    body.add(context.label("Ends at the first frame callback after live, not at pixels on the glass. There is no native bar: " +
      "a native screen has no runtime to boot. Bar: median of each stage; the number at its end: median of the totals.",
      TypeStyle.CAPTION, R.color.nuib_muted), 8f)
    body.addWrap(context.button("Record 10 warm samples", ButtonStyle.GHOST, "charts.firstFrame.record") { record() }, 4f)
  }

  /** As designed: a swatch per segment with its cold and warm medians. */
  private fun stageLegend(cold: ShowTime.Breakdown?, warm: ShowTime.Breakdown?): View {
    val legend = context.column(4f)
    val columns = if (wide) 3 else 2
    var row: LinearLayout? = null
    ShowTime.Segment.entries.filter { cold?.medianMs(it) != null || warm?.medianMs(it) != null }.forEachIndexed { index, segment ->
      if (index % columns == 0) row = LinearLayout(context).apply { orientation = HORIZONTAL }.also { legend.add(it, 4f) }
      val values = "${cold?.medianMs(segment)?.let(Format::oneDecimal) ?: "–"} / ${warm?.medianMs(segment)?.let(Format::oneDecimal) ?: "–"}"
      val swatch = View(context).apply { background = android.graphics.drawable.ColorDrawable(segmentColor(context, segment)) }
      val item = context.row(6f).apply {
        addView(swatch, LayoutParams(context.dp(10f), context.dp(10f)))
        add(context.label(segmentName(segment), TypeStyle.CAPTION), 6f)
        add(context.label(values, TypeStyle.CAPTION, R.color.nuib_muted).apply { typeface = Typeface.MONOSPACE }, 6f)
        contentDescription = "charts.firstFrame.legend ${segmentName(segment)} $values"
      }
      row?.addView(item, LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
    }
    legend.add(context.label("ms, cold / warm", TypeStyle.MICRO, R.color.nuib_muted), 4f)
    return legend
  }

  private fun segmentName(segment: ShowTime.Segment): String = when (segment) {
    ShowTime.Segment.WAIT_FOR_FRAME -> "wait for frame"
    else -> segment.serialized
  }
}
