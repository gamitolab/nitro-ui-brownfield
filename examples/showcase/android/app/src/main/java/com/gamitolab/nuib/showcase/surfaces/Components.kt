package com.gamitolab.nuib.showcase.surfaces

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.color
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.style
import com.gamitolab.nuib.showcase.measure.ConditionsProbe
import com.gamitolab.nuib.showcase.measure.findActivity
import com.google.android.material.button.MaterialButton
import nitroui.brownfield.BrownfieldRuntime
import nitroui.brownfield.RuntimeState
import nitroui.brownfield.SurfaceState

// Small native building blocks of the Surfaces and Interplay screens, drawn with the Nuib tokens.

fun Context.label(text: String = "", type: TypeStyle = TypeStyle.BODY, colorRes: Int = R.color.nuib_ink): TextView =
  TextView(this).apply {
    this.text = text
    style(type, colorRes)
  }

fun Context.column(spacingDp: Float = 12f, vararg views: View): LinearLayout = LinearLayout(this).apply {
  orientation = LinearLayout.VERTICAL
  views.forEach { add(it, spacingDp) }
}

fun Context.row(spacingDp: Float = 8f, vararg views: View): LinearLayout = LinearLayout(this).apply {
  orientation = LinearLayout.HORIZONTAL
  gravity = Gravity.CENTER_VERTICAL
  views.forEach { add(it, spacingDp) }
}

/** Adds `view` with `spacingDp` before it (none for the first child), sized to wrap in the stack's direction. */
fun LinearLayout.add(view: View, spacingDp: Float = 12f, weight: Float = 0f) {
  val vertical = orientation == LinearLayout.VERTICAL
  val params = if (vertical) {
    LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, weight)
  } else {
    LinearLayout.LayoutParams(if (weight > 0) 0 else ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, weight)
  }
  if (childCount > 0) {
    if (vertical) params.topMargin = context.dp(spacingDp) else params.marginStart = context.dp(spacingDp)
  }
  addView(view, params)
}

/** A flexible gap in a row. */
fun Context.spacer(): View = View(this)

fun LinearLayout.addSpacer() = add(context.spacer(), 0f, 1f)

/** A rounded rectangle: a fill and an optional edge, dashed when `dashed`. */
fun Context.rounded(fillRes: Int?, edgeRes: Int? = null, radiusDp: Float = 14f, edgeDp: Float = 1.5f, dashed: Boolean = false) =
  GradientDrawable().apply {
    cornerRadius = dp(radiusDp).toFloat()
    if (fillRes != null) setColor(color(fillRes)) else setColor(0)
    if (edgeRes != null) {
      if (dashed) setStroke(dp(edgeDp).coerceAtLeast(2), color(edgeRes), dp(6f).toFloat(), dp(4f).toFloat())
      else setStroke(dp(edgeDp).coerceAtLeast(2), color(edgeRes))
    }
  }

/** A screen whose content is one vertical stack in a scroll view, on the page colour. */
fun Context.scrollingColumn(content: LinearLayout): ScrollView = ScrollView(this).apply {
  setBackgroundColor(color(R.color.nuib_page))
  content.setPadding(dp(16f), dp(16f), dp(16f), dp(24f))
  addView(content, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
}

enum class Tone(val fill: Int, val deep: Int) {
  HOST(R.color.nuib_host_fill, R.color.nuib_host_deep),
  REACT(R.color.nuib_react_fill, R.color.nuib_react_deep),
  LIB(R.color.nuib_lib_fill, R.color.nuib_lib_deep),
  RUNTIME(R.color.nuib_rt_fill, R.color.nuib_rt_deep),
  RISK(R.color.nuib_risk, R.color.nuib_on),
  INK(R.color.nuib_ink, R.color.nuib_on),
  MUTED(R.color.nuib_paper, R.color.nuib_muted),
}

/** A small rounded tag, filled or outlined, in one of the ownership tones. */
class TagLabel(context: Context, text: String, tone: Tone, filled: Boolean = true) : TextView(context) {
  init {
    this.text = text
    setPadding(context.dp(8f), context.dp(3f), context.dp(8f), context.dp(3f))
    set(tone, filled)
  }

  fun set(tone: Tone, filled: Boolean) {
    style(TypeStyle.MICRO, if (filled) tone.deep else if (tone == Tone.RISK) R.color.nuib_risk else tone.deep)
    background = if (filled) context.rounded(tone.fill, null, 6f)
    else context.rounded(null, if (tone == Tone.MUTED) R.color.nuib_hairline else tone.deep, 6f, 1f)
  }
}

enum class ButtonStyle { PRIMARY, SECONDARY, GHOST }

/** The app's buttons: primary (host blue), secondary (outlined) and ghost (text only). */
fun Context.button(title: String, style: ButtonStyle, description: String? = null, action: () -> Unit): MaterialButton {
  val attribute = when (style) {
    ButtonStyle.PRIMARY -> com.google.android.material.R.attr.materialButtonStyle
    ButtonStyle.SECONDARY -> com.google.android.material.R.attr.materialButtonOutlinedStyle
    ButtonStyle.GHOST -> androidx.appcompat.R.attr.borderlessButtonStyle
  }
  return MaterialButton(this, null, attribute).apply {
    text = title
    isAllCaps = false
    contentDescription = description ?: title
    if (style == ButtonStyle.PRIMARY) {
      backgroundTintList = ColorStateList.valueOf(color(R.color.nuib_host))
      setTextColor(color(R.color.nuib_on))
    } else {
      setTextColor(color(R.color.nuib_host_deep))
    }
    setOnClickListener { action() }
  }
}

/** A rounded plate around one content view. */
fun Context.plate(content: View, fillRes: Int, edgeRes: Int? = null, paddingDp: Float = 16f): FrameLayout = FrameLayout(this).apply {
  background = rounded(fillRes, edgeRes)
  setPadding(dp(paddingDp), dp(paddingDp), dp(paddingDp), dp(paddingDp))
  addView(content)
}

/** The tones a callout takes: lib green (a note), react amber (a caveat) and risk red (only "Not representative"). */
enum class CalloutTone(val fill: Int, val edge: Int, val title: Int) {
  LIB(R.color.nuib_lib_fill, R.color.nuib_lib, R.color.nuib_lib_deep),
  REACT(R.color.nuib_react_fill, R.color.nuib_react, R.color.nuib_react_deep),
  RISK(R.color.nuib_risk_fill, R.color.nuib_risk, R.color.nuib_risk_deep),
}

/** A callout: a tinted plate with an optional title and a line. */
fun Context.callout(title: String?, text: String, tone: CalloutTone = CalloutTone.LIB): View {
  val content = column(4f)
  title?.let { content.add(label(it, TypeStyle.HEADING, tone.title), 4f) }
  content.add(label(text, TypeStyle.CALLOUT), 4f)
  return plate(content, tone.fill, tone.edge)
}

/** A rounded pill: filled in an ownership tone, or outlined on the page when `tone` is null. */
fun Context.chip(text: String, tone: Tone?, description: String? = null): TextView = TextView(this).apply {
  this.text = text
  style(TypeStyle.CAPTION, tone?.deep ?: R.color.nuib_ink)
  setPadding(dp(12f), dp(6f), dp(12f), dp(6f))
  background = if (tone != null) rounded(tone.fill, tone.deep, 999f, 1f) else rounded(R.color.nuib_paper, R.color.nuib_hairline, 999f, 1f)
  contentDescription = description ?: text
}

/** A banner over a host screen after a surface closed. */
fun Context.banner(text: String, action: Pair<String, () -> Unit>? = null): View {
  val icon = ImageView(this).apply {
    setImageResource(android.R.drawable.checkbox_on_background)
    imageTintList = ColorStateList.valueOf(color(R.color.nuib_host))
  }
  val line = row(8f, icon)
  line.add(label(text, TypeStyle.CALLOUT, R.color.nuib_host_deep), 8f, 1f)
  action?.let { (title, run) -> line.add(button(title, ButtonStyle.GHOST) { run() }) }
  return plate(line, R.color.nuib_host_fill, R.color.nuib_host, 12f)
}

/** A native list row: a title, an optional value in mono, an optional chevron. */
fun Context.listRow(title: String, value: String? = null, chevron: Boolean = false, description: String? = null, action: (() -> Unit)? = null): View {
  val row = row(8f, label(title, TypeStyle.BODY))
  row.addSpacer()
  value?.let { row.add(label(it, TypeStyle.MICRO, R.color.nuib_muted)) }
  if (chevron) row.add(label("›", TypeStyle.HEADING, R.color.nuib_line))
  row.setPadding(dp(16f), dp(12f), dp(16f), dp(12f))
  row.background = rounded(R.color.nuib_paper, null, 10f)
  row.minimumHeight = dp(48f)
  row.contentDescription = description ?: title
  action?.let { run -> row.isClickable = true; row.setOnClickListener { run() } }
  return row
}

fun describe(state: SurfaceState): String =
  when (state) {
    SurfaceState.Described -> "described"
    SurfaceState.Mounting -> "mounting"
    SurfaceState.Live -> "live"
    is SurfaceState.Failed -> "failed"
    SurfaceState.Closed -> "closed"
    SurfaceState.Suspended -> "suspended"
  }

/** The failure cause in its documented serialized form, for example "render-exception". */
fun cause(state: SurfaceState.Failed): String = state.failure.cause.serialized

/** The five lifecycle states, the current one filled (red when failed). */
class StateRowView(context: Context) : LinearLayout(context) {
  private val names = listOf("described", "mounting", "live", "failed", "closed")
  private val tags = names.map { TagLabel(context, it, Tone.MUTED, filled = false) }

  init {
    orientation = HORIZONTAL
    tags.forEach { add(it, 4f) }
    show(SurfaceState.Described)
  }

  fun show(state: SurfaceState) {
    show(when (state) {
      SurfaceState.Described -> "described"
      SurfaceState.Mounting -> "mounting"
      SurfaceState.Live -> "live"
      is SurfaceState.Failed -> "failed"
      SurfaceState.Closed, SurfaceState.Suspended -> "closed"
    })
  }

  /** Fills the state named `current`: one of described, mounting, live, failed, closed. */
  fun show(current: String) {
    names.zip(tags).forEach { (name, tag) ->
      if (name == current) tag.set(if (name == "failed") Tone.RISK else Tone.INK, true) else tag.set(Tone.MUTED, false)
    }
    contentDescription = "stateRow $current"
  }
}

/** A surface's name (amber tag), its state (pill) and a timing or note in mono. */
class SurfaceTagView(context: Context, name: String) : LinearLayout(context) {
  private val stateTag = TagLabel(context, "described", Tone.INK)
  private val note = context.label("", TypeStyle.MICRO, R.color.nuib_muted)

  init {
    orientation = HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
    add(TagLabel(context, name, Tone.REACT), 6f)
    add(stateTag, 6f)
    add(note, 6f)
  }

  /**
   * `measured` says the note is a measured time ("mounted in …"). The Not representative rule: from Debug, a simulator or
   * an emulator it is stamped, in the risk colour: "220.9 ms · Not representative" (the state pill reads "live").
   */
  fun show(state: SurfaceState, note: String?, measured: Boolean = false) {
    stateTag.text = describe(state)
    stateTag.set(if (state is SurfaceState.Failed) Tone.RISK else Tone.INK, true)
    val representative = context.findActivity()?.let { ConditionsProbe.current(it).isRepresentative } ?: true
    if (note != null && measured && !representative) {
      this.note.text = "${note.removePrefix("mounted in ")} · Not representative"
      this.note.setTextColor(context.color(R.color.nuib_risk))
      this.note.contentDescription = "surfaceTag.stamped ${this.note.text}"
    } else {
      this.note.text = note ?: ""
      this.note.setTextColor(context.color(R.color.nuib_muted))
      this.note.contentDescription = null
    }
  }
}

/** The ink plate at the top of the Surfaces screens: live surfaces counted by the host, and the runtime's state. */
class StatStripView(context: Context, extra: String? = null) : LinearLayout(context) {
  private val liveValue = context.label("0", TypeStyle.NUMBER, R.color.nuib_on)
  private val runtimeTag = TagLabel(context, "not started", Tone.RUNTIME)
  private val observer = { refresh() }

  init {
    orientation = HORIZONTAL
    background = context.rounded(R.color.nuib_ink, null)
    setPadding(context.dp(16f), context.dp(16f), context.dp(16f), context.dp(16f))
    contentDescription = "statStrip"
    liveValue.contentDescription = "statStrip.live"
    add(context.column(2f, context.label("Live surfaces", TypeStyle.CAPTION, R.color.nuib_on), liveValue,
      context.label("counted by the host", TypeStyle.MICRO, R.color.nuib_line)))
    addSpacer()
    val runtime = context.column(4f, context.label("Runtime", TypeStyle.CAPTION, R.color.nuib_line), wrap(runtimeTag))
    extra?.let { runtime.add(wrap(TagLabel(context, it, Tone.RUNTIME, filled = false)), 4f) }
    add(runtime)
    refresh()
  }

  private fun wrap(view: View) = FrameLayout(context).apply { addView(view) }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    SurfaceRegistry.observe(observer)
    refresh()
  }

  override fun onDetachedFromWindow() {
    SurfaceRegistry.removeObserver(observer)
    super.onDetachedFromWindow()
  }

  fun refresh() {
    liveValue.text = SurfaceRegistry.live.size.toString()
    runtimeTag.text = when (BrownfieldRuntime.state) {
      RuntimeState.NotStarted -> "not started"
      is RuntimeState.Booting -> "booting"
      RuntimeState.Ready -> "ready"
      is RuntimeState.Failed -> "failed"
    }
  }
}

/** The appearance a host passes to its surfaces, from the current configuration. */
val Context.isDark: Boolean
  get() = (resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
    android.content.res.Configuration.UI_MODE_NIGHT_YES

/** Adds `view` at its own width (not stretched), with `spacingDp` before it. */
fun LinearLayout.addWrap(view: View, spacingDp: Float = 12f) {
  val params = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)
  if (childCount > 0) {
    if (orientation == LinearLayout.VERTICAL) params.topMargin = context.dp(spacingDp) else params.marginStart = context.dp(spacingDp)
  }
  addView(view, params)
}

/** A row with a label on the left and `trailing` on the right. */
fun Context.labeledRow(title: String, trailing: View): LinearLayout =
  row(8f, label(title, TypeStyle.CALLOUT)).apply {
    addSpacer()
    add(trailing)
  }

/** A segmented control: a single-selection toggle group of outlined buttons; `onSelect` gets the selected index. */
fun Context.segmented(items: List<String>, selected: Int, description: String, onSelect: (Int) -> Unit): View {
  val group = com.google.android.material.button.MaterialButtonToggleGroup(this).apply {
    isSingleSelection = true
    isSelectionRequired = true
    contentDescription = description
  }
  val ids = items.mapIndexed { index, title ->
    val button = MaterialButton(this, null, com.google.android.material.R.attr.materialButtonOutlinedStyle).apply {
      id = View.generateViewId()
      text = title
      isAllCaps = false
      contentDescription = "$description.$title"
    }
    group.addView(button)
    if (index == selected) group.check(button.id)
    button.id
  }
  group.addOnButtonCheckedListener { _, checkedId, isChecked ->
    if (isChecked) onSelect(ids.indexOf(checkedId))
  }
  return group
}

/**
 * `P-upcoming`: a dashed plate with the "Upcoming" tag, a heading and one line on why it is not here. It draws no
 * control and no data: the feature is not in the library today.
 */
fun Context.upcoming(heading: String, text: String, description: String, open: (() -> Unit)? = null): View {
  val content = column(6f).apply {
    addWrap(TagLabel(context, "Upcoming", Tone.MUTED, filled = false), 0f)
    add(label(heading, TypeStyle.HEADING), 6f)
    add(label(text, TypeStyle.CALLOUT, R.color.nuib_muted), 4f)
  }
  return FrameLayout(this).apply {
    background = rounded(R.color.nuib_page, R.color.nuib_line, 12f, 1.5f, dashed = true)
    val pad = dp(14f)
    setPadding(pad, pad, pad, pad)
    addView(content)
    contentDescription = description
    if (open != null) {
      isClickable = true
      setOnClickListener { open() }
    }
  }
}
