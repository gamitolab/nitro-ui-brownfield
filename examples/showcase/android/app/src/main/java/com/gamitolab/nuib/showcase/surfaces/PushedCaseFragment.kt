package com.gamitolab.nuib.showcase.surfaces

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.fragment.app.Fragment
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TitledScreen
import com.gamitolab.nuib.showcase.Trails
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.color
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.instruments.Format
import com.gamitolab.nuib.showcase.stack
import com.gamitolab.showcaseui.TrailDetail
import nitroui.brownfield.SurfaceFragment
import nitroui.brownfield.SurfaceState

/**
 * A full-screen surface on the native stack. `TrailDetail` is a `SurfaceFragment`, added as a child of this
 * native screen, whose bottom band shows its state. "Cover with Map" pushes a native screen over it: the surface stays
 * live. Leaving the screen, or "Close surface", closes it.
 */
class PushedCaseFragment : CaseFragment() {
  override val screenTitle: String get() = context?.let { Trails.all(it)[0].name } ?: "Trail"

  private var surface: SurfaceFragment? = null
  private var tracker = SurfaceTracker("TrailDetail")
  private var tag: SurfaceTagView? = null
  private var stateRow: StateRowView? = null
  private var caption: TextView? = null
  private var mountedNote: String? = null

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    val tag = SurfaceTagView(context, "TrailDetail")
    val stateRow = StateRowView(context)
    val caption = context.label("", TypeStyle.CALLOUT, R.color.nuib_muted).apply { contentDescription = "pushed.caption" }
    val edge = context.dp(1.5f).coerceAtLeast(2)
    val holder = FrameLayout(context).apply {
      id = R.id.pushed_surface
      background = context.rounded(R.color.nuib_paper, R.color.nuib_react, 10f)
      setPadding(edge, edge, edge, edge)
      clipToOutline = true
    }
    val cover = context.button("Cover with Map", ButtonStyle.GHOST, "pushed.cover") { stack?.push(MapFragment()) }
    val close = context.button("Close surface", ButtonStyle.GHOST, "pushed.close") { closeSurface() }
    val band = context.column(8f).apply {
      addWrap(stateRow)
      add(caption, 8f)
      addWrap(context.row(8f, cover, close), 8f)
      setBackgroundColor(context.color(R.color.nuib_paper))
    }
    this.tag = tag
    this.stateRow = stateRow
    this.caption = caption
    return LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(context.color(R.color.nuib_page))
      setPadding(context.dp(16f), context.dp(12f), context.dp(16f), context.dp(8f))
      contentDescription = "screen.pushed"
      addWrap(tag)
      add(holder, 8f, 1f)
      add(band, 8f)
      (holder.layoutParams as LinearLayout.LayoutParams).height = 0
    }
  }

  override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
    super.onViewCreated(view, savedInstanceState)
    tracker.onState = { stateChanged(it) }
    tracker.onSample = { sample ->
      mountedNote = "mounted in ${Format.mountTime(sample.totalMs)}"
      stateChanged(tracker.state)
    }
    val scheme = if (requireContext().isDark) TrailDetail.ColorScheme.DARK else TrailDetail.ColorScheme.LIGHT
    val restored = childFragmentManager.findFragmentById(R.id.pushed_surface) as? SurfaceFragment
    val surface = if (restored != null) {
      // Re-created with the Activity (a night-mode switch): the same React tree comes back with its old props, and the
      // listener is not restored. Attach again and pass the new appearance.
      tracker.attach(restored) { restored.listener = it }
      runCatching { restored.updateProps(TrailDetail.props(trailId = 1.0, colorScheme = scheme)) }
      restored
    } else {
      tracker.willCreateHost()
      val made = TrailDetail.fragment(trailId = 1.0, colorScheme = scheme)
      tracker.attach(made) { made.listener = it }
      childFragmentManager.beginTransaction().add(R.id.pushed_surface, made).commit()
      made
    }
    this.surface = surface
    stateChanged(surface.state)
  }

  override fun onCovered(hidden: Boolean) {
    if (tracker.state != SurfaceState.Live) return
    if (hidden) {
      // Covered by the native Map screen: the surface stays live.
      caption?.text = "Covered by a native screen. Still live: nothing unmounts, scroll position stays."
    } else {
      stateChanged(SurfaceState.Live)
    }
  }

  override fun onPopped() {
    release(removeFragment = false)
  }

  override fun onDestroyView() {
    super.onDestroyView()
    tag = null
    stateRow = null
    caption = null
  }

  private fun closeSurface() {
    release(removeFragment = true)
    stack?.pop()
  }

  private fun release(removeFragment: Boolean) {
    val surface = surface ?: return
    surface.close()
    if (removeFragment) childFragmentManager.beginTransaction().remove(surface).commitNow()
    this.surface = null
    SurfaceRegistry.sweep()
    // Opened from Home's "Details", the screen goes back to Home: the Surfaces screen gets no notice.
    if (arguments?.getBoolean(ARG_NOTICE, true) != false) SurfacesFragment.closedNotice = "TrailDetail closed · host released"
  }

  private fun stateChanged(state: SurfaceState) {
    stateRow?.show(state)
    tag?.show(state, mountedNote, measured = true)
    caption?.text = when (state) {
      SurfaceState.Described, SurfaceState.Mounting -> "The host pushed the screen. The surface is mounting inside it."
      SurfaceState.Live -> "TrailDetail fills the pushed screen. The top bar is the host's."
      is SurfaceState.Failed -> "TrailDetail failed: ${cause(state)}."
      SurfaceState.Closed, SurfaceState.Suspended -> "Closed: host released."
    }
  }

  companion object {
    private const val ARG_NOTICE = "notice"

    /** The same screen for Home's "Details": trail 1, and no closed notice on the Surfaces screen. */
    fun fromHome() = PushedCaseFragment().apply { arguments = androidx.core.os.bundleOf(ARG_NOTICE to false) }
  }
}

/** The native screen that covers the surface in the pushed case. */
class MapFragment : Fragment(), TitledScreen {
  override val screenTitle: String get() = "Map"

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    return context.column(8f).apply {
      setBackgroundColor(context.color(R.color.nuib_host_fill))
      setPadding(context.dp(16f), context.dp(16f), context.dp(16f), 0)
      contentDescription = "screen.map"
      addWrap(TagLabel(context, "native", Tone.HOST))
      add(context.label("A native screen on top. The surface under it is still live.", TypeStyle.CALLOUT, R.color.nuib_host_deep), 8f)
    }
  }
}
