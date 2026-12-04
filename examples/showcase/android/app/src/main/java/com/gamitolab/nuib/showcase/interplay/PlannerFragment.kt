package com.gamitolab.nuib.showcase.interplay

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.color
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.surfaces.CaseFragment
import com.gamitolab.nuib.showcase.surfaces.SurfaceRegistry
import com.gamitolab.nuib.showcase.surfaces.SurfaceTagView
import com.gamitolab.nuib.showcase.surfaces.SurfaceTracker
import com.gamitolab.nuib.showcase.surfaces.TagLabel
import com.gamitolab.nuib.showcase.surfaces.Tone
import com.gamitolab.nuib.showcase.surfaces.add
import com.gamitolab.nuib.showcase.surfaces.addWrap
import com.gamitolab.nuib.showcase.surfaces.column
import com.gamitolab.nuib.showcase.surfaces.isDark
import com.gamitolab.nuib.showcase.surfaces.label
import com.gamitolab.nuib.showcase.surfaces.plate
import com.gamitolab.nuib.showcase.surfaces.rounded
import com.gamitolab.nuib.showcase.surfaces.row
import com.gamitolab.showcaseui.TrailPlanner
import nitroui.brownfield.SurfaceFragment

/**
 * Back inside a surface with inner steps, then out to native. `TrailPlanner` is a `SurfaceFragment` with a
 * navigation stack inside it (two steps), added as a child of this native screen. The destination's stack registers
 * its back callback first, so a callback the surface registers later is asked first: whether the back arrow and the
 * system back go to the inner step first is what this screen shows. This screen adds no back
 * handling of its own.
 */
class PlannerFragment : CaseFragment() {
  override val screenTitle: String get() = "Trail planner"

  private var surface: SurfaceFragment? = null
  private val tracker = SurfaceTracker("TrailPlanner")
  private var tag: SurfaceTagView? = null

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    val stackRow = context.row(8f, context.label("NATIVE STACK", TypeStyle.MICRO, R.color.nuib_host_deep),
      TagLabel(context, "Interplay", Tone.HOST), context.label("›", TypeStyle.CALLOUT, R.color.nuib_muted),
      TagLabel(context, "TrailPlanner", Tone.REACT))
    val strip = context.plate(context.column(8f).apply {
      addWrap(stackRow)
      add(context.label("Back: the back arrow or the system back gesture.", TypeStyle.CAPTION, R.color.nuib_muted), 8f)
    }, R.color.nuib_host_fill, R.color.nuib_host, 12f)
    val tag = SurfaceTagView(context, "TrailPlanner")
    this.tag = tag
    val edge = context.dp(1.5f).coerceAtLeast(2)
    val holder = FrameLayout(context).apply {
      id = R.id.planner_surface
      background = context.rounded(R.color.nuib_paper, R.color.nuib_react, 10f)
      setPadding(edge, edge, edge, edge)
      clipToOutline = true
    }
    return LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(context.color(R.color.nuib_page))
      setPadding(context.dp(16f), context.dp(12f), context.dp(16f), context.dp(12f))
      contentDescription = "screen.planner"
      add(strip)
      addWrap(tag, 8f)
      add(holder, 8f, 1f)
      (holder.layoutParams as LinearLayout.LayoutParams).height = 0
    }
  }

  override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
    super.onViewCreated(view, savedInstanceState)
    tracker.onState = { tag?.show(it, null) }
    val scheme = if (requireContext().isDark) TrailPlanner.ColorScheme.DARK else TrailPlanner.ColorScheme.LIGHT
    val restored = childFragmentManager.findFragmentById(R.id.planner_surface) as? SurfaceFragment
    val surface = if (restored != null) {
      // Re-created with the Activity: same React tree, old props, no listener. Attach again and pass the appearance.
      tracker.attach(restored) { restored.listener = it }
      runCatching { restored.updateProps(TrailPlanner.props(trailId = 2.0, colorScheme = scheme)) }
      restored
    } else {
      tracker.willCreateHost()
      val made = TrailPlanner.fragment(trailId = 2.0, colorScheme = scheme)
      tracker.attach(made) { made.listener = it }
      childFragmentManager.beginTransaction().add(R.id.planner_surface, made).commit()
      made
    }
    this.surface = surface
    tag?.show(surface.state, null)
  }

  override fun onPopped() {
    val surface = surface ?: return
    surface.close()
    this.surface = null
    SurfaceRegistry.sweep()
    InterplayFragment.plannerNotice = "Back left the surface · TrailPlanner closed"
  }

  override fun onDestroyView() {
    super.onDestroyView()
    tag = null
  }
}
