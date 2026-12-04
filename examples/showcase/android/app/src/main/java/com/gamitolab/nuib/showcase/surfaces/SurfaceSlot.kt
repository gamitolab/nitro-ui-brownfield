package com.gamitolab.nuib.showcase.surfaces

import android.content.Context
import android.content.res.ColorStateList
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.color
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.instruments.Format
import nitroui.brownfield.SurfaceFailure
import nitroui.brownfield.SurfaceHostView
import nitroui.brownfield.SurfaceState

/**
 * The slot a host screen keeps for one embedded surface (`SurfaceHostView`): the surface's tag and state above, an
 * amber edge around it (solid while live, dashed while mounting or closed, red when failed), the host-drawn fallback
 * when it fails, and a "Mount again" placeholder once it is closed. A closed host never opens again, so "Mount again"
 * creates a new host.
 *
 * The edge is drawn by a native frame around the host, inset by the edge width: a background on the host view itself
 * is covered by the surface. The appearance is passed in the props when the host is made; a night-mode switch
 * re-creates the Activity and with it the slot.
 *
 * @param heightDp the surface's height; null lets it fill the slot, whose own height the screen then bounds.
 * @param showTag false leaves out the tag above the surface, for a screen that draws its own header.
 * @param fallback the host-drawn view shown while the surface is failed; null draws the slot's own plate.
 * @param make creates a new host with the current props (called again by "Mount again").
 */
class SurfaceSlot(
  context: Context,
  val name: String,
  heightDp: Float?,
  showTag: Boolean = true,
  private val fallback: ((Context, SurfaceFailure) -> View)? = null,
  private val make: (Context) -> SurfaceHostView,
) : LinearLayout(context) {
  var host: SurfaceHostView? = null
    private set
  var tracker = SurfaceTracker(name)
    private set
  private val surfaceTag = SurfaceTagView(context, name)
  private val frame = FrameLayout(context)
  private val closedView: View
  private val edge = edgePx(context)
  private var mountedNote: String? = null
  private var noteIsTiming = false

  /** Called after every state change of the current host. */
  var onState: ((SurfaceState) -> Unit)? = null

  /** Called when "Retry" is tapped on the fallback, before `retry()`; the screen clears what made it fail. */
  var onRetry: (() -> Unit)? = null

  init {
    orientation = VERTICAL
    contentDescription = "slot.$name"
    if (showTag) addWrap(surfaceTag)
    frame.setPadding(edge, edge, edge, edge)
    closedView = context.column(8f, context.label("closed · host released", TypeStyle.MICRO, R.color.nuib_muted).apply {
      gravity = Gravity.CENTER
    }, context.button("Mount again", ButtonStyle.PRIMARY) { mount() }).apply {
      gravity = Gravity.CENTER_HORIZONTAL
      visibility = GONE
    }
    frame.addView(closedView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
    val frameHeight = heightDp?.let { context.dp(it) } ?: 0
    addView(frame, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, frameHeight, if (heightDp == null) 1f else 0f).apply {
      if (showTag) topMargin = context.dp(8f)
    })
    mount()
  }

  /** Creates a new host and puts it in the slot. It opens one main-looper message after it is attached to a window. */
  fun mount() {
    host?.let { frame.removeView(it) }
    val tracker = SurfaceTracker(name)
    tracker.onState = { state -> refresh(); onState?.invoke(state) }
    tracker.onSample = { sample ->
      mountedNote = "mounted in ${Format.mountTime(sample.totalMs)}"
      noteIsTiming = true
      refresh()
    }
    this.tracker = tracker
    mountedNote = null
    noteIsTiming = false
    tracker.willCreateHost()
    val host = make(context)
    // A unique id: the host saves its descriptor in its view state. The slot always builds a new host, so it does not
    // let a saved descriptor come back into it (a generated id can repeat after process death).
    host.id = View.generateViewId()
    host.isSaveEnabled = false
    tracker.attach(host) { host.listener = it }
    host.fallbackViewFactory = { fallbackContext, failure -> fallback?.invoke(fallbackContext, failure) ?: makeFallback(fallbackContext, failure) }
    frame.addView(host, 0, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    this.host = host
    closedView.visibility = GONE
    refresh()
  }

  /** Closes the surface and releases the host view; the slot shows "Mount again". */
  fun close() {
    host?.let {
      it.close()
      frame.removeView(it)
    }
    host = null
    SurfaceRegistry.sweep()
    closedView.visibility = VISIBLE
    refresh()
  }

  /** Replaces the surface's props; a live surface stays live and renders again. Invalid props throw and change nothing. */
  fun update(props: Map<String, Any?>) {
    runCatching { host?.updateProps(props) }
  }

  /** A note under the tag in place of the mount time, for example "props updated, no remount". */
  fun setNote(note: String?) {
    mountedNote = note
    noteIsTiming = false
    refresh()
  }

  /** What the fallback's Retry does: the screen clears what made it fail, then the host mounts again. */
  fun retry() {
    onRetry?.invoke()
    host?.retry()
  }

  /** Adds a view over the surface, inside the edge (for example skeleton rows while it mounts). */
  fun addOverlay(view: View) {
    frame.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
  }

  val state: SurfaceState
    get() = host?.state ?: SurfaceState.Closed

  private fun refresh() {
    val state = state
    var note = mountedNote
    var measured = noteIsTiming
    if (state is SurfaceState.Failed) { note = "cause ${cause(state)}"; measured = false }
    if (host == null) { note = "host released"; measured = false }
    surfaceTag.show(state, note, measured)
    frame.background = when (state) {
      SurfaceState.Live -> context.rounded(R.color.nuib_paper, R.color.nuib_react, 10f)
      is SurfaceState.Failed -> context.rounded(R.color.nuib_paper, R.color.nuib_risk, 10f)
      SurfaceState.Closed, SurfaceState.Suspended -> context.rounded(R.color.nuib_paper, R.color.nuib_line, 10f, dashed = true)
      SurfaceState.Described, SurfaceState.Mounting -> context.rounded(R.color.nuib_paper, R.color.nuib_react, 10f, dashed = true)
    }
  }

  /** The fallback the host shows while the surface is failed: drawn by the host, not by React. */
  private fun makeFallback(context: Context, failure: SurfaceFailure): View {
    val icon = ImageView(context).apply {
      setImageResource(android.R.drawable.stat_notify_error)
      imageTintList = ColorStateList.valueOf(context.color(R.color.nuib_risk))
    }
    // One line for the title and the cause, so the plate fits the smallest slot (104 dp).
    val title = context.row(8f, icon, context.label("$name failed", TypeStyle.HEADING, R.color.nuib_risk_deep),
      context.label("cause", TypeStyle.CAPTION, R.color.nuib_muted), TagLabel(context, failure.cause.serialized, Tone.RISK))
    val retry = context.button("Retry", ButtonStyle.SECONDARY) { retry() }
    val retryRow = context.row(8f, retry, context.label("Drawn by the host, not by React.", TypeStyle.CAPTION, R.color.nuib_muted))
    val column = context.column(8f).apply {
      addWrap(title)
      addWrap(retryRow, 4f)
    }
    return FrameLayout(context).apply {
      setBackgroundColor(context.color(R.color.nuib_risk_fill))
      contentDescription = "slot.$name.fallback"
      val pad = context.dp(16f)
      setPadding(pad, 0, pad, 0)
      addView(column, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER_VERTICAL))
    }
  }

  companion object {
    /**
     * The width of the edge around a surface, in whole px: 1.5 dp, at least 2 px. The host sits inside it, so a native
     * view drawn next to a slot (Compare's native list) uses the same inset, or its rows start at another pixel row.
     */
    fun edgePx(context: Context): Int = context.dp(1.5f).coerceAtLeast(2)
  }
}
