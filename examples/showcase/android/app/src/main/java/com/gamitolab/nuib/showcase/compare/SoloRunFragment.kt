package com.gamitolab.nuib.showcase.compare

import android.content.Context
import android.content.res.ColorStateList
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.view.Choreographer
import android.view.Gravity
import android.view.LayoutInflater
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.GridLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.fragment.app.Fragment
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TitledScreen
import com.gamitolab.nuib.showcase.charts.ChartsFragment
import com.gamitolab.nuib.showcase.Trails
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.color
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.instruments.FrameDeadline
import com.gamitolab.nuib.showcase.instruments.Format
import com.gamitolab.nuib.showcase.instruments.ScriptedScroll
import com.gamitolab.nuib.showcase.measure.ConditionsProbe
import com.gamitolab.nuib.showcase.measure.ConditionsView
import com.gamitolab.nuib.showcase.measure.FrameRecorder
import com.gamitolab.nuib.showcase.measure.MemorySampler
import com.gamitolab.nuib.showcase.stack
import com.gamitolab.nuib.showcase.surfaces.ButtonStyle
import com.gamitolab.nuib.showcase.surfaces.SurfaceSlot
import com.gamitolab.nuib.showcase.surfaces.TagLabel
import com.gamitolab.nuib.showcase.surfaces.Tone
import com.gamitolab.nuib.showcase.surfaces.add
import com.gamitolab.nuib.showcase.surfaces.addWrap
import com.gamitolab.nuib.showcase.surfaces.button
import com.gamitolab.nuib.showcase.surfaces.column
import com.gamitolab.nuib.showcase.surfaces.isDark
import com.gamitolab.nuib.showcase.surfaces.label
import com.gamitolab.nuib.showcase.surfaces.rounded
import com.gamitolab.nuib.showcase.surfaces.row
import com.gamitolab.showcaseui.TrailList
import com.google.android.material.progressindicator.LinearProgressIndicator
import java.util.concurrent.Executors
import kotlin.math.roundToInt
import nitroui.brownfield.SurfaceState

/**
 * Solo run: one list on screen at a time, the same scripted scroll, three runs per side, alternating native,
 * Nitro UI, native, ...
 *
 * A run mounts one full-width list (the native `RecyclerView`, or a `TrailList` host created for the run and closed
 * after it), waits 1,000 ms idle once the list is ready (Nitro UI: `live` and the lookup of its scroll view), then sets
 * the offset once per `Choreographer` frame from one clock ([ScriptedScroll]) for the run length. [FrameRecorder]
 * records the whole scroll window into its preallocated buffers; memory is read at the start and the end, off the main
 * thread. If the lookup fails, the Nitro UI runs are manual and flagged.
 *
 * A run is discarded when the app leaves the foreground (pause), the list is touched (a scripted run), the thermal
 * status changes, or a system alert takes the window focus. Leaving the screen discards too; Stop returns to ready.
 * The finished series goes to [SoloRunStore].
 */
class SoloRunFragment : Fragment(), TitledScreen {
  override val screenTitle: String get() = "Solo run"

  private enum class Screen { READY, MEASURING, RESULT, DISCARDED }

  private enum class Phase { MOUNTING, IDLE, SCROLLING, ENDING }

  private enum class Reason(val sentence: String) {
    FOREGROUND("The app left the foreground during run %d."),
    TOUCHED("The list was touched during run %d."),
    THERMAL("The thermal state changed during run %d."),
    ALERT("A system alert appeared during run %d."),
    LEFT("The screen was left during run %d."),
    FAILED("TrailList failed to mount during run %d."),
  }

  private val main = Handler(Looper.getMainLooper())
  private val recorder = FrameRecorder()
  private val finished = mutableListOf<SoloRunStore.Run>()
  private var root: FrameLayout? = null
  private var screen = Screen.READY
  private var discarded: Pair<Reason, Int>? = null

  // The run in progress.
  private var generation = 0
  private var phase = Phase.MOUNTING
  private var side = SoloRunStore.Side.NATIVE
  private var list: RecyclerView? = null
  private var slot: SurfaceSlot? = null
  private var manual = false
  private var rangePx = 0
  private var velocityPxPerS = 0.0
  private var lengthMs = 10_000.0
  private var scrollStartNs = 0L
  private var memoryStartBytes = 0L
  private var thermalAtStart: Int? = null
  private var holder: FrameLayout? = null
  /** The column header above the run's list: "native list" / "Nitro UI list" and the widget, as on Compare. */
  private var headerSlot: FrameLayout? = null
  private var heading: TextView? = null
  private var swatch: View? = null
  private var progress: LinearProgressIndicator? = null
  private var progressLabel: TextView? = null
  private var instruction: TextView? = null
  private var lookupNote: TextView? = null

  private val frame = object : Choreographer.FrameCallback {
    override fun doFrame(frameTimeNanos: Long) {
      if (phase != Phase.SCROLLING) return
      if (scrollStartNs == 0L) scrollStartNs = frameTimeNanos
      val elapsedMs = (frameTimeNanos - scrollStartNs) / 1_000_000.0
      if (elapsedMs >= lengthMs) {
        endRun()
        return
      }
      val target = list
      if (!manual && target != null) {
        val offset = ScriptedScroll.offset(elapsedMs, velocityPxPerS, rangePx.toDouble()).roundToInt()
        val delta = offset - target.computeVerticalScrollOffset()
        if (delta != 0) target.scrollBy(0, delta)
      }
      Choreographer.getInstance().postFrameCallback(this)
    }
  }

  /** The band's progress, at 10 Hz, outside the frame callback. */
  private val ticker = object : Runnable {
    override fun run() {
      showProgress()
      if (phase == Phase.SCROLLING) main.postDelayed(this, 100)
    }
  }

  private val focusCheck = Runnable { discard(if (isResumed) Reason.ALERT else Reason.FOREGROUND) }

  private val thermalListener: Any? = if (Build.VERSION.SDK_INT >= 29) {
    PowerManager.OnThermalStatusChangedListener { status ->
      if (screen == Screen.MEASURING && thermalAtStart != null && status != thermalAtStart) discard(Reason.THERMAL)
    }
  } else null

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    val root = object : FrameLayout(context) {
      // A system alert takes the focus without pausing the Activity; leaving the app pauses it a moment later.
      override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
        super.onWindowFocusChanged(hasWindowFocus)
        main.removeCallbacks(focusCheck)
        if (!hasWindowFocus && screen == Screen.MEASURING) main.postDelayed(focusCheck, 300)
      }

      override fun onVisibilityAggregated(isVisible: Boolean) {
        super.onVisibilityAggregated(isVisible)
        // Posted: this can run while the view tree is being detached.
        if (!isVisible) main.post { discard(Reason.LEFT) }
      }
    }.apply {
      setBackgroundColor(context.color(R.color.nuib_page))
      contentDescription = "screen.soloRun"
    }
    this.root = root
    if (Build.VERSION.SDK_INT >= 29) power()?.addThermalStatusListener(thermalListener as PowerManager.OnThermalStatusChangedListener)
    render()
    return root
  }

  override fun onPause() {
    super.onPause()
    discard(Reason.FOREGROUND)
  }

  override fun onDestroyView() {
    cancelRun()
    main.removeCallbacks(focusCheck)
    if (Build.VERSION.SDK_INT >= 29) power()?.removeThermalStatusListener(thermalListener as PowerManager.OnThermalStatusChangedListener)
    root = null
    super.onDestroyView()
  }

  private fun power(): PowerManager? = context?.getSystemService(Context.POWER_SERVICE) as? PowerManager

  private fun thermalStatus(): Int? = if (Build.VERSION.SDK_INT >= 29) power()?.currentThermalStatus else null

  // region Run control

  private fun start() {
    finished.clear()
    discarded = null
    startRun()
  }

  private fun startRun() {
    val activity = activity ?: return
    val settings = CompareSettings.current
    generation++
    side = if (finished.size % 2 == 0) SoloRunStore.Side.NATIVE else SoloRunStore.Side.REACT
    phase = Phase.MOUNTING
    manual = false
    scrollStartNs = 0L
    lengthMs = settings.runLengthS * 1_000.0
    val density = resources.displayMetrics.density
    velocityPxPerS = density * if (settings.speed == CompareSettings.Speed.SLOW) ScriptedScroll.SLOW_PER_S else ScriptedScroll.FAST_PER_S
    thermalAtStart = thermalStatus()
    screen = Screen.MEASURING
    SoloRunStore.runInProgress = finished.size + 1
    render()
    recorder.reset()
    recorder.start(activity.window, ConditionsProbe.refreshRateHz(activity))
    val run = generation
    val holder = holder ?: return
    headerSlot?.let { slot ->
      slot.removeAllViews()
      val native = side == SoloRunStore.Side.NATIVE
      slot.addView(activity.listColumnHeader(side.tag, if (native) Tone.HOST else Tone.REACT,
        if (native) "RecyclerView" else "surface TrailList", ColumnSide.FULL).apply {
        contentDescription = "solo.columnHeader ${side.tag}"
      }, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }
    if (side == SoloRunStore.Side.NATIVE) {
      val adapter = TrailListAdapter(Trails.all(activity), full = true).apply { update(settings.items, settings.cell) }
      val native = RecyclerView(activity).apply {
        layoutManager = LinearLayoutManager(activity)
        setHasFixedSize(true)
        this.adapter = adapter
        setBackgroundColor(activity.color(R.color.nuib_paper))
        contentDescription = "solo.nativeList"
      }
      holder.addView(native, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
      native.post { if (run == generation) listReady(native) }
    } else {
      val slot = SurfaceSlot(activity, "TrailList", heightDp = null, showTag = false) { hostContext ->
        TrailList.view(hostContext, items = settings.items.toDouble(), cell = cellKind(settings.cell), size = TrailList.CellSize.FULL,
          colorScheme = if (hostContext.isDark) TrailList.ColorScheme.DARK else TrailList.ColorScheme.LIGHT)
      }
      slot.contentDescription = "solo.reactList"
      slot.onState = { state ->
        if (run == generation && phase == Phase.MOUNTING) when (state) {
          SurfaceState.Live -> lookFor(slot, run, attempts = 10)
          is SurfaceState.Failed -> discard(Reason.FAILED)
          else -> Unit
        }
      }
      this.slot = slot
      holder.addView(slot, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }
  }

  /** The lookup after `live`: the list can arrive a layout pass later, so it tries every 50 ms, then the run is manual. */
  private fun lookFor(slot: SurfaceSlot, run: Int, attempts: Int) {
    if (run != generation) return
    val rowPx = requireContext().dp(72f)
    val found = slot.host?.let { ListScrollLookup.find(it) }?.takeIf { ListScrollLookup.isDrivable(it, CompareSettings.current.items, rowPx) }
    if (found != null || attempts <= 0) listReady(found) else main.postDelayed({ lookFor(slot, run, attempts - 1) }, 50)
  }

  /** The list is ready (null: the Nitro UI list cannot be reached, a manual run): 1,000 ms idle, then the scroll. */
  private fun listReady(target: RecyclerView?) {
    list = target
    manual = target == null
    phase = Phase.IDLE
    showProgress()
    val run = generation
    main.postDelayed({ if (run == generation) beginScroll() }, 1_000)
  }

  private fun beginScroll() {
    val run = generation
    rangePx = list?.let(ListScrollLookup::range) ?: 0
    recorder.reset()
    MEMORY_THREAD.execute {
      val bytes = MemorySampler.totalPssBytes()
      main.post { if (run == generation) memoryStartBytes = bytes }
    }
    phase = Phase.SCROLLING
    scrollStartNs = 0L
    Choreographer.getInstance().postFrameCallback(frame)
    main.post(ticker)
  }

  private fun endRun() {
    phase = Phase.ENDING
    main.removeCallbacks(ticker)
    val frames = recorder.snapshot()
    recorder.stop()
    // A scripted scroll asks for a frame on every refresh, so every interval counts; a hand-scrolled run (or a list
    // with nothing to scroll) has pauses, which are idle gaps, not slow frames.
    // A scripted scroll over a non-empty range asks for a frame on every refresh: nothing in it is idle.
    val framesDue = !manual && rangePx != 0
    val summary = FrameDeadline.summarize(frames.vsyncMs, frames.totalsMs, frames.deadlinesMs, frames.periodsMs,
      skipIdleGaps = true, intendedMs = frames.intendedMs, framesDue = framesDue)
    val run = generation
    // The single memory thread runs the start sample before this one.
    MEMORY_THREAD.execute {
      val bytes = MemorySampler.totalPssBytes()
      main.post {
        if (run != generation) return@post
        finished += SoloRunStore.Run(finished.size + 1, side, frames, summary, memoryStartBytes, bytes, manual, framesDue)
        tearDownList()
        if (finished.size < RUNS) startRun() else finishSeries()
      }
    }
  }

  private fun finishSeries() {
    val activity = activity ?: return
    val settings = CompareSettings.current
    val frames = finished.sumOf { it.summary.frames }
    val conditions = ConditionsProbe.current(activity, settings.items, settings.cell.title, settings.runLengthS.toDouble(), frames)
    SoloRunStore.runInProgress = null
    SoloRunStore.last = SoloRunStore.Series(finished.toList(), conditions, settings, FrameRecorder.usesDeadlineMetric)
    generation++
    screen = Screen.RESULT
    render()
  }

  /** Discards the run in progress with its reason (ignored when no run is in progress). */
  private fun discard(reason: Reason) {
    if (screen != Screen.MEASURING) return
    if (reason == Reason.TOUCHED && manual) return
    val number = finished.size + 1
    cancelRun()
    finished.clear()
    discarded = reason to number
    screen = Screen.DISCARDED
    if (root != null && isAdded) render()
  }

  /** Stop: the run's numbers are not used, back to the plan. */
  private fun stop() {
    if (screen != Screen.MEASURING) return
    cancelRun()
    finished.clear()
    screen = Screen.READY
    render()
  }

  private fun cancelRun() {
    SoloRunStore.runInProgress = null
    generation++
    phase = Phase.ENDING
    Choreographer.getInstance().removeFrameCallback(frame)
    main.removeCallbacks(ticker)
    main.removeCallbacks(focusCheck)
    recorder.stop()
    recorder.reset()
    tearDownList()
  }

  /** Closes the Nitro UI host made for the run, or drops the native list. */
  private fun tearDownList() {
    slot?.let { if (it.host != null) it.close() }
    slot = null
    list = null
    holder?.removeAllViews()
  }

  // endregion

  // region Screens

  private fun render() {
    val root = root ?: return
    val context = root.context
    holder = null
    headerSlot = null
    heading = null
    swatch = null
    progress = null
    progressLabel = null
    instruction = null
    lookupNote = null
    root.removeAllViews()
    val view = when (screen) {
      Screen.READY -> ready(context)
      Screen.MEASURING -> measuring(context)
      Screen.RESULT -> result(context)
      Screen.DISCARDED -> discardedView(context)
    }
    root.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
  }

  /** Scrolling content above a raised bottom bar with one primary button. */
  private fun withBar(context: Context, content: LinearLayout, action: View, description: String): View {
    val scroll = ScrollView(context).apply {
      content.setPadding(context.dp(16f), context.dp(12f), context.dp(16f), context.dp(16f))
      addView(content, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
    val bar = FrameLayout(context).apply {
      background = context.rounded(R.color.nuib_paper, R.color.nuib_hairline, 0f, 1f)
      setPadding(context.dp(16f), context.dp(12f), context.dp(16f), context.dp(16f))
      addView(action, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
    return LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      contentDescription = description
      addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
      addView(bar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
  }

  /** A plate with a small tab and an optional title, like the design's sheets. */
  private fun sheet(context: Context, tab: String, title: String?, vararg body: View): View = context.column(8f).apply {
    background = context.rounded(R.color.nuib_paper, R.color.nuib_hairline, 12f, 1f)
    setPadding(context.dp(14f), context.dp(12f), context.dp(14f), context.dp(12f))
    addWrap(TagLabel(context, tab, Tone.MUTED, filled = false))
    title?.let { add(context.label(it, TypeStyle.HEADING), 8f) }
    body.forEach { add(it, 6f) }
  }

  private fun ready(context: Context): View {
    val settings = CompareSettings.current
    val plan = context.column(0f)
    repeat(RUNS) { index ->
      val native = index % 2 == 0
      plan.add(context.row(12f,
        context.label("Run ${index + 1}", TypeStyle.CAPTION).apply { typeface = android.graphics.Typeface.MONOSPACE; minWidth = context.dp(48f) },
        TagLabel(context, if (native) "native list" else "Nitro UI list", if (native) Tone.HOST else Tone.REACT),
      ).apply {
        minimumHeight = context.dp(36f)
        addView(View(context), LinearLayout.LayoutParams(0, 1, 1f))
        addView(context.label("${settings.runLengthS} s", TypeStyle.CAPTION, R.color.nuib_muted).apply { typeface = android.graphics.Typeface.MONOSPACE })
        contentDescription = "solo.plan.run${index + 1}"
      }, 0f)
    }
    val conditions = ConditionsView(context, detail = true).apply {
      show(ConditionsProbe.current(requireActivity(), settings.items, settings.cell.title, settings.runLengthS.toDouble()))
    }
    val content = context.column(12f,
      context.label("One list on screen at a time, the same scripted scroll, three runs per side, alternating.", TypeStyle.CALLOUT),
      sheet(context, "plan · 6 runs", null, plan),
      context.column(0f,
        context.label("Settings in force", TypeStyle.CAPTION, R.color.nuib_muted),
        context.label(settingsLine(settings), TypeStyle.CAPTION).apply {
          typeface = android.graphics.Typeface.MONOSPACE
          contentDescription = "solo.settings"
        }),
      conditions,
    )
    return withBar(context, content, context.button("Start", ButtonStyle.PRIMARY, "solo.start") { start() }, "solo.ready")
  }

  private fun measuring(context: Context): View {
    val swatch = View(context)
    val heading = context.label("", TypeStyle.HEADING).apply { setSingleLine(); contentDescription = "solo.runHeading" }
    val top = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      addView(swatch, LinearLayout.LayoutParams(context.dp(12f), context.dp(12f)))
      addView(heading, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = context.dp(10f) })
      addView(context.button("Stop", ButtonStyle.SECONDARY, "solo.stop") { stop() })
    }
    val progress = LinearProgressIndicator(context).apply {
      max = 1_000
      setIndicatorColor(context.color(R.color.nuib_host))
      trackColor = context.color(R.color.nuib_hairline)
      contentDescription = "solo.progress"
    }
    val progressLabel = context.label("", TypeStyle.CAPTION, R.color.nuib_muted).apply {
      typeface = android.graphics.Typeface.MONOSPACE
      contentDescription = "solo.progressLabel"
    }
    val recording = context.label("Recording frame interval and memory", TypeStyle.CAPTION, R.color.nuib_muted)
    val instruction = context.label("", TypeStyle.CAPTION).apply {
      typeface = android.graphics.Typeface.create(android.graphics.Typeface.SANS_SERIF, android.graphics.Typeface.BOLD)
      contentDescription = "solo.instruction"
    }
    val lookupNote = context.label(CompareFragment.UNSUPPORTED_LOOKUP, TypeStyle.CAPTION, R.color.nuib_muted).apply {
      contentDescription = "solo.lookupNote"
    }
    val band = context.column(8f, top, progress, progressLabel, context.column(0f, recording, instruction, lookupNote)).apply {
      setBackgroundColor(context.color(R.color.nuib_paper))
      setPadding(context.dp(16f), context.dp(12f), context.dp(16f), context.dp(12f))
      contentDescription = "solo.band"
    }
    // Any touch on the list during a scripted run discards it; the wrapper sees touches before the host does.
    val holder = object : FrameLayout(context) {
      override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN && (phase == Phase.IDLE || phase == Phase.SCROLLING)) {
          discard(Reason.TOUCHED)
          if (screen != Screen.MEASURING) return true
        }
        return super.dispatchTouchEvent(event)
      }
    }.apply { setBackgroundColor(context.color(R.color.nuib_paper)) }
    val headerSlot = FrameLayout(context).apply { setBackgroundColor(context.color(R.color.nuib_page)) }
    this.holder = holder
    this.headerSlot = headerSlot
    this.heading = heading
    this.swatch = swatch
    this.progress = progress
    this.progressLabel = progressLabel
    this.instruction = instruction
    this.lookupNote = lookupNote
    showProgress()
    return LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      contentDescription = "solo.measuring"
      addView(band, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
      addView(View(context).apply { setBackgroundColor(context.color(R.color.nuib_hairline)) }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, context.dp(1f)))
      addView(headerSlot, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, context.dp(ListColumns.HEADER_DP)))
      addView(holder, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
    }
  }

  /** As designed: "Run N of 6 · side", the progress and "x.x s of y s", and what to do with the list. */
  private fun showProgress() {
    val context = context ?: return
    val react = side == SoloRunStore.Side.REACT
    val title = "Run ${finished.size + 1} of $RUNS · ${side.title}"
    heading?.text = title
    heading?.contentDescription = "solo.runHeading $title"
    swatch?.background = context.rounded(if (react) R.color.nuib_react_fill else R.color.nuib_host_fill, if (react) R.color.nuib_react_deep else R.color.nuib_host_deep, 3f, 1.5f)
    progress?.setIndicatorColor(context.color(if (react) R.color.nuib_react else R.color.nuib_host))
    val elapsedMs = if (phase == Phase.SCROLLING && scrollStartNs != 0L) (System.nanoTime() - scrollStartNs) / 1_000_000.0 else 0.0
    val clamped = elapsedMs.coerceIn(0.0, lengthMs)
    progress?.setProgressCompat((clamped / lengthMs * 1_000).roundToInt(), false)
    val label = "${Format.oneDecimal(clamped / 1_000)} s of ${(lengthMs / 1_000).roundToInt()} s"
    progressLabel?.text = label
    progressLabel?.contentDescription = "solo.progressLabel $label"
    val doNow = if (manual) MANUAL else "Do not touch the list"
    instruction?.text = doNow
    instruction?.contentDescription = "solo.instruction $doNow"
    // A scripted Nitro UI run drives the list found by the unsupported lookup, and says so.
    lookupNote?.visibility = if (react && list != null && !manual) View.VISIBLE else View.GONE
  }

  private fun result(context: Context): View {
    val series = SoloRunStore.last ?: return ready(context)
    val native = series.pooled(SoloRunStore.Side.NATIVE)
    val react = series.pooled(SoloRunStore.Side.REACT)
    val runsPerSide = series.runs(SoloRunStore.Side.NATIVE).size
    val framesLine = if (native.frames == react.frames) "$runsPerSide runs per side · ${thousands(native.frames)} frames each"
    else "$runsPerSide runs per side · ${thousands(native.frames)} native, ${thousands(react.frames)} Nitro UI frames"
    val content = context.column(8f)
    content.addWrap(context.row(10f, TagLabel(context, "solo run", Tone.INK), context.label("Per side, from solo runs", TypeStyle.HEADING)))
    content.add(context.percentileTable(native, react), 8f)
    content.add(context.label(framesLine, TypeStyle.CAPTION, R.color.nuib_muted).apply {
      typeface = android.graphics.Typeface.MONOSPACE
      contentDescription = "solo.result.frames $framesLine"
    }, 8f)
    content.add(context.label("Memory, whole process, start to end of a run (mean of $runsPerSide): native list " +
      "${signed(series.memoryDeltaMB(SoloRunStore.Side.NATIVE))} MB · Nitro UI list ${signed(series.memoryDeltaMB(SoloRunStore.Side.REACT))} MB",
      TypeStyle.CAPTION).apply { contentDescription = "solo.result.memory $text" }, 4f)
    if (series.runs(SoloRunStore.Side.REACT).any { !it.manual }) content.add(context.label(CompareFragment.UNSUPPORTED_LOOKUP,
      TypeStyle.CAPTION, R.color.nuib_muted).apply { contentDescription = "solo.result.lookupNote" }, 4f)
    if (series.anyManual) content.add(context.label("The Nitro UI runs were scrolled by hand: this build could not reach the " +
      "list's scroll view. Their numbers are flagged manual.", TypeStyle.CAPTION, R.color.nuib_react_deep).apply {
      contentDescription = "solo.result.manual"
    }, 4f)
    content.add(ConditionsView(context, detail = false).apply { show(series.conditions) }, 8f)
    content.add(context.soloChartCaption(native.frames, react.frames, runsPerSide, series.usesDeadlineMetric), 8f)
    content.add(context.button("Open the frame interval chart", ButtonStyle.SECONDARY, "solo.openChart") {
      stack?.push(ChartsFragment.newInstance(ChartsFragment.Chart.FRAME))
    }, 12f)
    content.add(context.button("Run again", ButtonStyle.PRIMARY, "solo.runAgain") { screen = Screen.READY; render() }, 8f)
    content.setPadding(context.dp(16f), context.dp(12f), context.dp(16f), context.dp(16f))
    content.contentDescription = if (series.conditions.isRepresentative) "solo.result" else "solo.result.notRepresentative"
    return ScrollView(context).apply {
      addView(content, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
  }

  private fun discardedView(context: Context): View {
    val (reason, number) = discarded ?: (Reason.LEFT to 1)
    val side = if (number % 2 == 1) SoloRunStore.Side.NATIVE else SoloRunStore.Side.REACT
    val rules = context.column(4f)
    listOf("The app leaves the foreground.", "The list is touched during the run.", "The thermal state changes.", "A system alert appears.").forEach {
      rules.add(context.label("•  $it", TypeStyle.CAPTION), 4f)
    }
    val content = context.column(12f,
      sheet(context, "discarded", "Run discarded",
        context.label(reason.sentence.format(number), TypeStyle.CALLOUT).apply { contentDescription = "solo.discarded.reason $text" },
        context.label("Run $number of $RUNS · ${side.title}. Its numbers are not used.", TypeStyle.CAPTION, R.color.nuib_muted)),
      sheet(context, "discard rules", "A run is discarded when", rules),
    )
    return withBar(context, content, context.button("Run again", ButtonStyle.PRIMARY, "solo.runAgain") {
      screen = Screen.READY
      render()
    }, "solo.discarded")
  }

  // endregion

  private fun cellKind(cell: CompareSettings.Cell) = if (cell == CompareSettings.Cell.IMAGE) TrailList.CellKind.IMAGE else TrailList.CellKind.TEXT

  private fun settingsLine(settings: CompareSettings) =
    "Items ${thousands(settings.items)} · ${settings.cell.title} cells · ${settings.speed.title} · ${settings.runLengthS} s"

  private fun signed(value: Double?): String = when {
    value == null -> "–"
    value > 0 && Format.oneDecimal(value) != "0.0" -> "+${Format.oneDecimal(value)}"
    else -> Format.oneDecimal(value)
  }

  private companion object {
    const val RUNS = 6
    const val MANUAL = "The scripted scroll needs the list's scroll view, which this build cannot reach. Scroll this list by " +
      "hand until the run ends."

    /** One thread for the slow memory call. */
    val MEMORY_THREAD = Executors.newSingleThreadExecutor { runnable -> Thread(runnable, "showcase-solo-memory").apply { isDaemon = true } }
  }
}
