package dev.nitroui.brownfield.example.contract.android

import android.app.Activity
import android.content.Context
import android.graphics.Color
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.fragment.app.DialogFragment
import androidx.fragment.app.Fragment
import nitroui.brownfield.SurfaceDescriptor
import nitroui.brownfield.SurfaceFragment
import nitroui.brownfield.SurfaceHostView

/** The React screens of src/index.tsx, opened through the base's API. Only these lines name the base's types. */
object Screens {
  fun orders(label: String): SurfaceFragment = SurfaceFragment.newInstance(SurfaceDescriptor.create("OrdersScreen", mapOf("label" to label)))

  fun shop(run: Boolean): SurfaceFragment = SurfaceFragment.newInstance(SurfaceDescriptor.create("ShopScreen", mapOf("run" to run)))

  fun plain(): SurfaceFragment = SurfaceFragment.newInstance(SurfaceDescriptor.create("PlainScreen"))

  fun editor(): SurfaceFragment = SurfaceFragment.newInstance(SurfaceDescriptor.create("EditorScreen"))

  /** An embedded React block, for a native screen that shows two of them at once. */
  fun ordersBlock(context: Context, label: String): SurfaceHostView = SurfaceHostView(context, SurfaceDescriptor.create("OrdersScreen", mapOf("label" to label)))
}

/** Small view helpers shared by the native screens. */
object Ui {
  fun column(context: Context): LinearLayout = LinearLayout(context).apply {
    orientation = LinearLayout.VERTICAL
    setPadding(24, 24, 24, 24)
  }

  fun text(context: Context, value: String, size: Float = 14f): TextView = TextView(context).apply {
    text = value
    textSize = size
  }

  fun button(context: Context, title: String, onClick: () -> Unit): Button = Button(context).apply {
    text = title
    isAllCaps = false
    setOnClickListener { onClick() }
  }

  val fill = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
}

/** A plain native screen pushed over a React screen, so that screen is covered. */
class CoverFragment : Fragment() {
  override fun onCreateView(inflater: LayoutInflater, parent: ViewGroup?, savedInstanceState: Bundle?): View {
    val column = Ui.column(requireContext())
    column.setBackgroundColor(Color.parseColor("#FEF3C7"))
    column.addView(Ui.text(requireContext(), "A native screen covers the React screen below", 18f))
    return column
  }
}

/** A native screen with two embedded React blocks; the second is added later, so it becomes active last. */
class TwoBlocksFragment : Fragment() {
  lateinit var top: SurfaceHostView
  lateinit var bottom: SurfaceHostView
  private lateinit var column: LinearLayout

  override fun onCreateView(inflater: LayoutInflater, parent: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    column = Ui.column(context)
    top = Screens.ordersBlock(context, "top")
    bottom = Screens.ordersBlock(context, "bottom")
    column.addView(top, Ui.fill)
    return column
  }

  fun addBottom() = column.addView(bottom, Ui.fill)

  fun removeBottom() {
    bottom.close()
    column.removeView(bottom)
  }
}

/**
 * Two blocks side by side. Block B is shown at once; block A is added later, so it is the later one before a
 * full-screen cover (scenario `latest-cover`).
 */
class SideBySideFragment : Fragment() {
  lateinit var blockA: SurfaceHostView
  lateinit var blockB: SurfaceHostView
  private lateinit var row: LinearLayout

  override fun onCreateView(inflater: LayoutInflater, parent: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    row = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
    blockA = Screens.ordersBlock(context, "A")
    blockB = Screens.ordersBlock(context, "B")
    row.addView(FrameLayout(context), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f))
    row.addView(blockB, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f))
    return row
  }

  /** Puts block A in the left half, before block B in the row. */
  fun addBlockA() {
    val match = ViewGroup.LayoutParams.MATCH_PARENT
    (row.getChildAt(0) as FrameLayout).addView(blockA, FrameLayout.LayoutParams(match, match))
  }
}

/** A native full-screen Activity over the app's own (scenario `latest-cover`): the app's screens pause under it. */
class CoverActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    setContentView(Ui.text(this, "A native Activity covers the app's screen", 20f))
    current = this
  }

  override fun onDestroy() {
    if (current === this) current = null
    super.onDestroy()
  }

  companion object {
    /** The open cover, so a scenario can close it. */
    var current: CoverActivity? = null
  }
}

/** Two React screens in tabs: the hidden one is covered. */
class TabsFragment : Fragment() {
  val first = Screens.orders("A")
  val second = Screens.orders("B")

  override fun onCreateView(inflater: LayoutInflater, parent: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    val column = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    val bar = LinearLayout(context)
    bar.addView(Ui.button(context, "Tab A") { select(0) })
    bar.addView(Ui.button(context, "Tab B") { select(1) })
    column.addView(bar)
    val slot = FrameLayout(context).apply { id = R.id.tab_slot }
    column.addView(slot, Ui.fill)
    return column
  }

  override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
    if (savedInstanceState != null) return
    childFragmentManager.beginTransaction().add(R.id.tab_slot, first).add(R.id.tab_slot, second).hide(second).commitNow()
  }

  fun select(index: Int) {
    val (shown, hidden) = if (index == 0) first to second else second to first
    childFragmentManager.beginTransaction().hide(hidden).show(shown).commitNow()
  }
}

/** A native sheet: a dialog over the current screen. */
class NativeSheet : DialogFragment() {
  override fun onCreateView(inflater: LayoutInflater, parent: ViewGroup?, savedInstanceState: Bundle?): View =
    Ui.column(requireContext()).apply { addView(Ui.text(requireContext(), "A native sheet", 18f)) }
}

/** A sheet that shows a React screen. */
class ReactSheet : DialogFragment() {
  private companion object {
    const val SHEET_HEIGHT = 900
  }

  val screen = Screens.orders("B")

  override fun onCreateView(inflater: LayoutInflater, parent: ViewGroup?, savedInstanceState: Bundle?): View =
    FrameLayout(requireContext()).apply {
      id = R.id.sheet_slot
    }

  override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
    if (savedInstanceState == null) childFragmentManager.beginTransaction().add(R.id.sheet_slot, screen).commitNow()
  }

  override fun onStart() {
    super.onStart()
    // A dialog window wraps its content, and a React screen has no size of its own before React renders: the slot gets
    // no width and the React view no height, so the screen never mounts (it waits for a non-empty layout).
    // An exact window size gives both, like the base's dialog tests do.
    dialog?.window?.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, SHEET_HEIGHT)
  }
}
