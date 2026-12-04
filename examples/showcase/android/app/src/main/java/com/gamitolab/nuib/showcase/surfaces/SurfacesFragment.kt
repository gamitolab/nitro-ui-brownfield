package com.gamitolab.nuib.showcase.surfaces

import android.graphics.Typeface
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.fragment.app.Fragment
import com.gamitolab.nuib.showcase.Destination
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TitledScreen
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.stack
import com.gamitolab.nuib.showcase.style
import com.google.android.material.button.MaterialButton

/**
 * A screen pushed on a destination's stack that closes its surfaces when it is popped (`isRemoving`, the
 * `isMovingFromParent` of iOS) and leaves a notice for the screen below. On a configuration change the view is
 * destroyed too, but not for good: [onPopped] is not called then.
 */
abstract class CaseFragment : Fragment(), TitledScreen {
  override fun onDestroyView() {
    if (isRemoving) onPopped() else onRecreating()
    super.onDestroyView()
  }

  /** The screen left the stack for good. */
  open fun onPopped() {}

  /** The view goes away for a configuration change; embedded hosts are rebuilt, so close them. */
  open fun onRecreating() {}

  /**
   * Called when the screen is shown again after the one above it was popped, once that screen's teardown ran.
   * `hidden` is true when a screen was pushed over this one.
   */
  open fun onCovered(hidden: Boolean) {}

  override fun onHiddenChanged(hidden: Boolean) {
    super.onHiddenChanged(hidden)
    view?.post { if (isAdded) onCovered(isHidden) }
  }
}

/** The four hosting cases and the count of live surfaces, with X-ray. */
class SurfacesFragment : CaseFragment() {
  override val screenTitle: String get() = Destination.SURFACES.title

  private var content: LinearLayout? = null
  private var caption: TextView? = null
  private var overlay: XRayOverlay? = null
  private var xrayButton: MaterialButton? = null
  private var banner: View? = null
  private var regions: List<View> = emptyList()
  private var xrayOn = false

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    val strip = StatStripView(context)
    val caption = context.label("Pick a case to see where the surface sits.", TypeStyle.CALLOUT, R.color.nuib_muted)
    val xray = context.button("X-ray", ButtonStyle.SECONDARY, "surfaces.xray") { toggleXRay() }.apply { isCheckable = true }
    val cards = listOf(
      context.caseCard(1, StackDiagramView.Kind.EMBEDDED, "A block inside a native screen", "SurfaceHostView") { show(EmbeddedFragment()) },
      context.caseCard(2, StackDiagramView.Kind.PUSHED, "A full screen on the native stack", "SurfaceFragment") { show(PushedCaseFragment()) },
      context.caseCard(3, StackDiagramView.Kind.TWO, "Two surfaces alive at once", "SurfaceHostView × 2") { show(TwoSurfacesFragment()) },
      context.caseCard(4, StackDiagramView.Kind.SHEET, "A surface in a sheet", "inside a native sheet") { show(SheetCaseFragment()) },
    )
    val inspectorRow = context.row(8f).apply {
      add(context.label("Lifecycle inspector: what is alive right now", TypeStyle.HEADING, R.color.nuib_lib_deep), 0f, 1f)
      add(context.label("›", TypeStyle.HEADING, R.color.nuib_lib_deep), 8f)
    }
    val inspector = context.plate(inspectorRow, R.color.nuib_lib_fill, R.color.nuib_lib).apply {
      contentDescription = "surfaces.inspector"
      isClickable = true
      setOnClickListener { show(LifecycleFragment()) }
    }

    val column = context.column(16f, strip, context.row(8f).apply {
      add(caption, 0f, 1f)
      add(xray, 8f)
    }, context.pair(cards[0], cards[1]), context.pair(cards[2], cards[3]), inspector)
    val scroll = context.scrollingColumn(column)
    val overlay = XRayOverlay(context).apply { visibility = View.GONE }
    scroll.setOnScrollChangeListener { _, _, _, _, _ -> if (xrayOn) overlay.invalidate() }

    this.content = column
    this.caption = caption
    this.overlay = overlay
    this.xrayButton = xray
    regions = listOf(strip) + cards + inspector
    return FrameLayout(context).apply {
      contentDescription = "screen.surfaces"
      addView(scroll)
      addView(overlay, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }
  }

  override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
    super.onViewCreated(view, savedInstanceState)
    showNotice()
  }

  override fun onDestroyView() {
    content = null
    caption = null
    overlay = null
    xrayButton = null
    banner = null
    regions = emptyList()
    super.onDestroyView()
  }

  override fun onCovered(hidden: Boolean) {
    if (!hidden) showNotice()
  }

  private fun showNotice() {
    val content = content ?: return
    banner?.let { content.removeView(it) }
    banner = null
    val notice = closedNotice ?: return
    closedNotice = null
    val made = requireContext().banner("$notice · ${SurfaceRegistry.live.size} live surfaces")
    made.contentDescription = "surfaces.closedBanner"
    content.addView(made, 0, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
      bottomMargin = requireContext().dp(16f)
    })
    banner = made
  }

  private fun show(screen: Fragment) {
    stack?.push(screen)
  }

  private fun toggleXRay() {
    xrayOn = !xrayOn
    overlay?.visibility = if (xrayOn) View.VISIBLE else View.GONE
    xrayButton?.isChecked = xrayOn
    caption?.apply {
      text = if (xrayOn) "Nothing here is React yet." else "Pick a case to see where the surface sits."
      if (xrayOn) {
        style(TypeStyle.CAPTION, R.color.nuib_ink)
        setTypeface(typeface, Typeface.BOLD)
      } else {
        style(TypeStyle.CALLOUT, R.color.nuib_muted)
      }
    }
    overlay?.show(regions.map { it to XRayOverlay.Owner.Native })
  }

  companion object {
    /** A line a case screen leaves when its surface closed, shown once as a banner here. */
    var closedNotice: String? = null
  }
}
