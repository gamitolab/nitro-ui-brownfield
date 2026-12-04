package com.gamitolab.nuib.showcase

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Paint
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.GridLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.fragment.app.Fragment
import com.gamitolab.nuib.showcase.instruments.Format
import com.gamitolab.nuib.showcase.instruments.ShowTime
import com.gamitolab.nuib.showcase.measure.ColdSampleStore
import com.gamitolab.nuib.showcase.measure.ConditionsProbe
import com.gamitolab.nuib.showcase.measure.ConditionsView
import com.gamitolab.nuib.showcase.surfaces.ButtonStyle
import com.gamitolab.nuib.showcase.surfaces.PushedCaseFragment
import com.gamitolab.nuib.showcase.surfaces.StateRowView
import com.gamitolab.nuib.showcase.surfaces.SurfaceTagView
import com.gamitolab.nuib.showcase.surfaces.SurfaceTracker
import com.gamitolab.nuib.showcase.surfaces.Tone
import com.gamitolab.nuib.showcase.surfaces.XRayOverlay
import com.gamitolab.nuib.showcase.surfaces.add
import com.gamitolab.nuib.showcase.surfaces.addWrap
import com.gamitolab.nuib.showcase.surfaces.button
import com.gamitolab.nuib.showcase.surfaces.chip
import com.gamitolab.nuib.showcase.surfaces.column
import com.gamitolab.nuib.showcase.surfaces.isDark
import com.gamitolab.nuib.showcase.surfaces.label
import com.gamitolab.nuib.showcase.surfaces.listRow
import com.gamitolab.nuib.showcase.surfaces.plate
import com.gamitolab.nuib.showcase.surfaces.rounded
import com.gamitolab.nuib.showcase.surfaces.row
import com.gamitolab.showcaseui.TrailCard
import com.google.android.material.button.MaterialButton
import nitroui.brownfield.BootReport
import nitroui.brownfield.BootStage
import nitroui.brownfield.BrownfieldRuntime
import nitroui.brownfield.BrownfieldRuntimeListener
import nitroui.brownfield.RuntimeState
import nitroui.brownfield.StageOutcome
import nitroui.brownfield.SurfaceHostView
import nitroui.brownfield.SurfaceState
import nitroui.brownfield.SurfaceTimings

/**
 * Home: a native screen with one React card (`TrailCard`, trail 1) in a 168 dp block, four native rows to the
 * other destinations, the runtime, bundle and build chips, and "About these numbers". X-ray (the bar action) shows the
 * legend and outlines who owns each region.
 *
 * The block follows the card's state: live (the surface, "Details" and the state row), mounting (the descriptor and the
 * four boot stages, marked as the runtime reports them) and failed (the cause, Retry). The host stays in the block
 * while it mounts or fails, under a native panel: the documented path mounts a host attached to a window.
 *
 * Under the LAZY boot policy this card is the first surface after launch, so its time to show is the cold sample of this
 * launch, kept by [ColdSampleStore]. When the Activity is re-created (a night-mode switch) the
 * card mounts again on the ready runtime: a warm sample, shown in the tag and not stored.
 */
class HomeFragment : Fragment(), TitledScreen, BarActionScreen {
  override val screenTitle: String get() = "Trails"

  private class Views(
    val block: FrameLayout,
    val card: SurfaceHostView,
    val tag: SurfaceTagView,
    val live: LinearLayout,
    val liveState: StateRowView,
    val mounting: View,
    val descriptor: TextView,
    val stages: BootStagesView,
    val failed: View,
    val cause: TextView,
    val legend: View,
    val overlay: XRayOverlay,
    val runtimeChip: TextView,
    val native: List<View>,
  )

  private var views: Views? = null
  private var xrayButton: MaterialButton? = null
  private var xrayOn = false
  private var failing = false
  private var mountedNote: String? = null
  private val main = Handler(Looper.getMainLooper())

  // The card is tracked like every other host, so it counts in the Surfaces screens' live count and inspector.
  private val tracker = SurfaceTracker("TrailCard").apply {
    onState = { render() }
    onSample = { sample -> record(sample) }
    onTimings = { timings -> stagesFrom(timings) }
  }

  private val runtimeListener = object : BrownfieldRuntimeListener {
    override fun onRuntimeStateChanged(state: RuntimeState) = onMain { runtimeChanged(state) }
    override fun onBootFinished(report: BootReport) = onMain { report.stages.forEach { mark(it.stage, it.outcome) } }
  }

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()

    val headline = TextView(context).apply {
      text = "This screen is native.\nThe card below is React."
      style(TypeStyle.TITLE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 24f)
      contentDescription = "home.headline"
    }

    // `TrailCard.view(context, trailId, units, fail, showSave, colorScheme)` is generated from the surface's props type.
    tracker.willCreateHost() // t0: just before the host is created.
    // The appearance is passed at creation: a night-mode switch re-creates the Activity and with it this card.
    val card: SurfaceHostView = TrailCard.view(context, trailId = 1.0, units = TrailCard.Units.KM, colorScheme = scheme())
    card.id = R.id.home_trail_card
    tracker.attach(card) { card.listener = it }
    card.contentDescription = "home.trailCard"
    // The block draws its own failed panel over the host, so the host's fallback is only a plain ground.
    card.fallbackViewFactory = { fallbackContext, _ -> View(fallbackContext).apply { setBackgroundColor(fallbackContext.color(R.color.nuib_page)) } }

    // Live: the surface, a native "Details" button and the state row.
    val details = context.button("Details", ButtonStyle.SECONDARY, "home.details") { stack?.push(PushedCaseFragment.fromHome()) }.compact()
    val liveState = StateRowView(context)
    val live = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, context.dp(96f)))
      addView(FrameLayout(context).apply {
        addView(details, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.END or Gravity.CENTER_VERTICAL))
        setPadding(0, 0, context.dp(12f), 0)
      }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, context.dp(36f)))
      addView(liveState, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
        marginStart = context.dp(8f)
        topMargin = context.dp(4f)
      })
    }

    // Mounting: the descriptor the host was given, the boot stages and the state row.
    val descriptor = context.label("", TypeStyle.MICRO).apply {
      background = context.rounded(null, R.color.nuib_react_deep, 8f, dashed = true)
      setPadding(context.dp(10f), context.dp(6f), context.dp(10f), context.dp(6f))
      contentDescription = "home.descriptor"
    }
    val stages = BootStagesView(context)
    val mounting = context.column(6f, descriptor, stages, StateRowView(context).apply { show("mounting") }).apply {
      setBackgroundColor(context.color(R.color.nuib_page))
      setPadding(context.dp(8f), context.dp(8f), context.dp(8f), context.dp(4f))
      contentDescription = "home.mounting"
    }

    // Failed: the cause, Retry, and the line that says the app carries on.
    val cause = context.label("", TypeStyle.CAPTION).apply { typeface = android.graphics.Typeface.MONOSPACE; contentDescription = "home.cause" }
    val retry = context.button("Retry", ButtonStyle.SECONDARY, "home.retry") { retry() }.compact()
    val plateRow = context.row(12f).apply {
      add(context.column(0f, context.label("TrailCard failed", TypeStyle.HEADING, R.color.nuib_risk_deep), cause), 0f, 1f)
      add(retry, 12f)
    }
    val failed = context.column(6f,
      context.plate(plateRow, R.color.nuib_risk_fill, R.color.nuib_risk, 12f),
      context.label("Only this surface failed. The app carries on.", TypeStyle.CAPTION, R.color.nuib_muted),
    ).apply {
      addWrap(StateRowView(context).apply { show("failed") }, 6f)
      setBackgroundColor(context.color(R.color.nuib_page))
      setPadding(context.dp(8f), context.dp(8f), context.dp(8f), context.dp(4f))
      contentDescription = "home.failed"
    }

    val edge = context.dp(1.5f).coerceAtLeast(2)
    val block = FrameLayout(context).apply {
      setPadding(edge, edge, edge, edge)
      contentDescription = "home.cardBlock"
      addView(live, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
      addView(mounting, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
      addView(failed, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }
    // The surface tag sits on the block's top edge, on the page colour.
    val tag = SurfaceTagView(context, "TrailCard").apply {
      setBackgroundColor(context.color(R.color.nuib_page))
      setPadding(context.dp(4f), 0, context.dp(4f), 0)
      contentDescription = "home.trailCard.tag"
    }
    val cardArea = FrameLayout(context).apply {
      addView(block, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, context.dp(168f)).apply { topMargin = context.dp(14f) })
      addView(tag, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, context.dp(28f)).apply { marginStart = context.dp(12f) })
    }

    // Four native rows to the other destinations.
    val rows = context.column(1f,
      tabRow(context, "Compare the two lists", R.drawable.ic_compare, "home.row.compare", Destination.COMPARE),
      tabRow(context, "See the behaviour charts", R.drawable.ic_charts, "home.row.charts", Destination.CHARTS),
      tabRow(context, "Host a surface four ways", R.drawable.ic_surfaces, "home.row.surfaces", Destination.SURFACES),
      tabRow(context, "Native and React together", R.drawable.ic_interplay, "home.row.interplay", Destination.INTERPLAY),
    )

    // The runtime's state, where the bundle comes from and the build configuration, then "About these numbers".
    val runtimeChip = context.chip("runtime", Tone.RUNTIME, "home.chip.runtime")
    val conditions = ConditionsProbe.current(requireActivity())
    val chips = context.row(8f, runtimeChip,
      context.chip("bundle ${ConditionsView.bundle(conditions)}", Tone.LIB, "home.chip.bundle").apply {
        // The bundle source chip opens the developer loop.
        isClickable = true
        setOnClickListener { stack?.push(com.gamitolab.nuib.showcase.interplay.DevLoopFragment()) }
      },
      context.chip(ConditionsView.build(conditions), null, "home.chip.build"))
    val about = context.label("About these numbers", TypeStyle.CALLOUT, R.color.nuib_host_deep).apply {
      paintFlags = paintFlags or Paint.UNDERLINE_TEXT_FLAG
      minHeight = context.dp(44f)
      gravity = Gravity.CENTER_VERTICAL
      contentDescription = "home.about"
      isClickable = true
      setOnClickListener { stack?.push(AboutNumbersFragment()) }
    }
    val status = context.column(4f).apply {
      addWrap(chips)
      addWrap(about, 4f)
    }

    // The way to see the failed state: TrailCard's `fail` prop makes it throw while rendering.
    val fail = context.button("Make the card fail (fail prop)", ButtonStyle.GHOST, "home.fail") { fail() }

    val content = context.column(18f, headline, cardArea, rows, status).apply {
      addWrap(fail, 0f)
      setPadding(context.dp(16f), context.dp(8f), context.dp(16f), context.dp(24f))
    }
    val scroll = ScrollView(context).apply {
      addView(content, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
    val legend = context.row(8f,
      context.chip("host", Tone.HOST), context.chip("library", Tone.LIB), context.chip("runtime", Tone.RUNTIME), context.chip("React", Tone.REACT),
    ).apply {
      setPadding(context.dp(16f), context.dp(4f), context.dp(16f), context.dp(4f))
      minimumHeight = context.dp(44f)
      contentDescription = "home.xrayLegend"
      visibility = View.GONE
    }
    val overlay = XRayOverlay(context).apply { visibility = View.GONE }
    scroll.setOnScrollChangeListener { _, _, _, _, _ -> if (xrayOn) overlay.invalidate() }

    views = Views(block, card, tag, live, liveState, mounting, descriptor, stages, failed, cause, legend, overlay, runtimeChip,
      listOf(headline, rows, status))
    descriptor.text = describeProps()
    render()
    return FrameLayout(context).apply {
      contentDescription = "screen.home"
      setBackgroundColor(context.color(R.color.nuib_page))
      addView(LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        addView(legend, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
      })
      addView(overlay, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }
  }

  override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
    super.onViewCreated(view, savedInstanceState)
    BrownfieldRuntime.addListener(runtimeListener)
    runtimeChanged(BrownfieldRuntime.state)
  }

  /**
   * The card has a fixed id, so after a re-creation it restores the descriptor it saved, with the appearance of the
   * previous configuration. Pass the current one again.
   */
  override fun onViewStateRestored(savedInstanceState: Bundle?) {
    super.onViewStateRestored(savedInstanceState)
    if (savedInstanceState != null) {
      runCatching { views?.card?.updateProps(props()) }
    }
  }

  override fun onDestroyView() {
    BrownfieldRuntime.removeListener(runtimeListener)
    views = null
    super.onDestroyView()
  }

  override fun barAction(context: Context): View =
    xrayButton ?: context.button("X-ray", ButtonStyle.GHOST, "home.xray") { toggleXRay() }.also { button ->
      button.isCheckable = true
      xrayButton = button
      paintXRayButton()
    }

  private fun scheme() = if (requireContext().isDark) TrailCard.ColorScheme.DARK else TrailCard.ColorScheme.LIGHT

  private fun props() = TrailCard.props(trailId = 1.0, units = TrailCard.Units.KM, fail = if (failing) true else null, colorScheme = scheme())

  /** The descriptor as the host was given it: the surface's name and its props, in the generated facade's own form. */
  private fun describeProps(): String {
    val props = props().entries.joinToString(", ") { (key, value) -> "\"$key\": ${json(value)}" }
    return "{ \"name\": \"${TrailCard.NAME}\",\n  \"props\": { $props } }"
  }

  private fun json(value: Any?): String =
    when (value) {
      null -> "null"
      is String -> "\"$value\""
      is Double -> if (value % 1.0 == 0.0) value.toLong().toString() else value.toString()
      else -> value.toString()
    }

  private fun tabRow(context: Context, title: String, icon: Int, description: String, destination: Destination): View {
    val row = context.listRow(title, chevron = true, description = description) { (activity as? MainActivity)?.select(destination) }
    (row as LinearLayout).addView(ImageView(context).apply {
      setImageResource(icon)
      imageTintList = ColorStateList.valueOf(context.color(R.color.nuib_host_deep))
    }, 0, LinearLayout.LayoutParams(context.dp(20f), context.dp(20f)).apply { marginEnd = context.dp(12f) })
    return row
  }

  private fun fail() {
    failing = true
    runCatching { views?.card?.updateProps(props()) }
  }

  private fun retry() {
    failing = false
    val card = views?.card ?: return
    runCatching { card.updateProps(props()) } // a failed surface keeps valid props for its next retry()
    card.retry()
  }

  private fun render() {
    val v = views ?: return
    val state = tracker.state
    val isLive = state == SurfaceState.Live || state == SurfaceState.Suspended
    val isFailed = state is SurfaceState.Failed
    val isMounting = !isLive && !isFailed && state != SurfaceState.Closed
    if (isFailed) mountedNote = null // a retry mounts again; that mount is not timed (one sample per host)
    v.tag.show(state, if (isLive) mountedNote else null, measured = true)
    v.liveState.show(state)
    v.mounting.visibility = if (isMounting) View.VISIBLE else View.GONE
    v.failed.visibility = if (isFailed) View.VISIBLE else View.GONE
    if (state is SurfaceState.Failed) v.cause.text = state.failure.cause.serialized
    if (isFailed) v.stages.unmark(BootStage.MOUNT)
    if (isLive) v.stages.mark(BootStage.MOUNT)
    // While a panel covers the surface, the surface leaves the accessibility tree.
    v.live.importantForAccessibility = if (isLive) View.IMPORTANT_FOR_ACCESSIBILITY_AUTO else View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    v.block.background = requireContext().rounded(if (xrayOn) R.color.nuib_react_fill else null, R.color.nuib_react_deep, 14f, dashed = isMounting)
    if (xrayOn) v.overlay.invalidate()
  }

  private fun runtimeChanged(state: RuntimeState) {
    val v = views ?: return
    v.runtimeChip.text = when (state) {
      RuntimeState.NotStarted -> "runtime not started"
      is RuntimeState.Booting -> "runtime booting"
      RuntimeState.Ready -> "runtime ready"
      is RuntimeState.Failed -> "runtime failed"
    }
    // The stages before the one now booting are done; a ready runtime has done all three (or did them earlier).
    when (state) {
      is RuntimeState.Booting -> BOOT_ORDER.takeWhile { it != state.stage }.forEach { v.stages.mark(it) }
      RuntimeState.Ready -> BOOT_ORDER.forEach { v.stages.mark(it) }
      else -> Unit
    }
  }

  private fun stagesFrom(timings: SurfaceTimings) {
    timings.boot.forEach { mark(it.stage, it.outcome) }
    mark(timings.mount.stage, timings.mount.outcome)
  }

  private fun mark(stage: BootStage, outcome: StageOutcome) {
    when (outcome) {
      is StageOutcome.Ran, StageOutcome.AlreadyDone, is StageOutcome.MergedInto -> views?.stages?.mark(stage)
      is StageOutcome.Failed, StageOutcome.NotReached -> Unit
    }
  }

  private fun toggleXRay() {
    xrayOn = !xrayOn
    paintXRayButton()
    val v = views ?: return
    v.legend.visibility = if (xrayOn) View.VISIBLE else View.GONE
    v.overlay.visibility = if (xrayOn) View.VISIBLE else View.GONE
    v.overlay.show(v.native.map { it to XRayOverlay.Owner.Native } + (v.card to XRayOverlay.Owner.React("TrailCard")))
    render()
  }

  private fun paintXRayButton() {
    val button = xrayButton ?: return
    button.isChecked = xrayOn
    button.backgroundTintList = ColorStateList.valueOf(if (xrayOn) button.context.color(R.color.nuib_host_fill) else 0)
  }

  /** A cold sample goes to the on-disk log with its conditions; a warm one is only shown. Both show in the tag. */
  private fun record(sample: ShowTime.Sample) {
    val activity = activity ?: return
    if (sample.kind == ShowTime.Kind.COLD) {
      ColdSampleStore.append(activity, ShowTime.ColdSample(sample, ConditionsProbe.current(activity)))
    }
    mountedNote = "mounted in ${Format.mountTime(sample.totalMs)}"
    render()
  }

  private fun onMain(block: () -> Unit) {
    if (Looper.myLooper() == Looper.getMainLooper()) block() else main.post(block)
  }

  private fun MaterialButton.compact(): MaterialButton = apply {
    insetTop = 0
    insetBottom = 0
    minHeight = context.dp(32f)
    minimumHeight = context.dp(32f)
  }

  private companion object {
    val BOOT_ORDER = listOf(BootStage.CREATE_HERMES, BootStage.PREPARE_BYTECODE, BootStage.EVALUATE)
  }
}

/** The four boot stages in two columns: a filled runtime dot and a check once a stage is done. */
class BootStagesView(context: Context) : GridLayout(context) {
  private val order = listOf(BootStage.CREATE_HERMES, BootStage.PREPARE_BYTECODE, BootStage.EVALUATE, BootStage.MOUNT)
  private val done = mutableSetOf<BootStage>()
  private val rows = order.associateWith { stage ->
    val dot = View(context)
    val name = context.label(stage.serialized, TypeStyle.MICRO)
    val check = context.label("✓", TypeStyle.MICRO, R.color.nuib_rt_deep)
    Triple(dot, name, check)
  }

  init {
    columnCount = 2
    contentDescription = "home.bootStages"
    for (stage in order) {
      val (dot, name, check) = rows.getValue(stage)
      val cell = context.row(6f).apply {
        addView(dot, LinearLayout.LayoutParams(context.dp(10f), context.dp(10f)))
        add(name, 6f)
        add(check, 4f)
      }
      addView(cell, LayoutParams(spec(UNDEFINED), spec(UNDEFINED, 1f)).apply {
        width = 0
        setMargins(0, 0, context.dp(12f), context.dp(4f))
      })
    }
    paint()
  }

  fun mark(stage: BootStage) {
    if (done.add(stage)) paint()
  }

  fun unmark(stage: BootStage) {
    if (done.remove(stage)) paint()
  }

  private fun paint() {
    for ((stage, views) in rows) {
      val (dot, name, check) = views
      val isDone = stage in done
      dot.background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        if (isDone) {
          setColor(context.color(R.color.nuib_rt))
          setStroke(context.dp(1.5f), context.color(R.color.nuib_rt_deep))
        } else {
          setColor(0)
          setStroke(context.dp(1.5f), context.color(R.color.nuib_rt_deep), context.dp(2f).toFloat(), context.dp(2f).toFloat())
        }
      }
      name.setTextColor(context.color(if (isDone) R.color.nuib_ink else R.color.nuib_muted))
      check.visibility = if (isDone) View.VISIBLE else View.INVISIBLE
      (name.parent as? View)?.contentDescription = "stage ${stage.serialized} ${if (isDone) "done" else "pending"}"
    }
  }
}

/** A plain Android row: photo, name, subtitle. Used by the sheet case. */
fun Context.nativeTrailRow(trail: Trail): View {
  val context = this
  val row = LinearLayout(context)
  row.orientation = LinearLayout.HORIZONTAL
  row.gravity = Gravity.CENTER_VERTICAL
  row.setPadding(context.dp(16f), 0, context.dp(16f), 0)
  row.background = GradientDrawable().apply {
    cornerRadius = context.dp(10f).toFloat()
    setColor(context.color(R.color.nuib_paper))
  }
  row.contentDescription = "home.nativeRow"

  val photo = ImageView(context)
  photo.setImageResource(context.resources.getIdentifier(trail.image, "drawable", context.packageName))
  photo.scaleType = ImageView.ScaleType.CENTER_CROP
  photo.clipToOutline = true
  photo.background = GradientDrawable().apply { cornerRadius = context.dp(8f).toFloat() }
  row.addView(photo, LinearLayout.LayoutParams(context.dp(48f), context.dp(48f)))

  val texts = LinearLayout(context)
  texts.orientation = LinearLayout.VERTICAL
  texts.addView(TextView(context).apply { text = trail.name; style(TypeStyle.BODY); setTypeface(typeface, android.graphics.Typeface.BOLD) })
  texts.addView(TextView(context).apply {
    text = "${trail.region} · ${"%.1f".format(trail.distanceKm)} km · ${trail.ascentM} m"
    style(TypeStyle.CAPTION, R.color.nuib_muted)
  })
  row.addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = context.dp(12f) })
  row.addView(TextView(context).apply { text = "NATIVE"; style(TypeStyle.MICRO, R.color.nuib_host_deep) })
  return row
}
