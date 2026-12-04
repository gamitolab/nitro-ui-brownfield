package com.gamitolab.nuib.showcase.compare

import android.content.Context
import android.content.res.Configuration
import android.graphics.Typeface
import android.os.Bundle
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.fragment.app.Fragment
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.gamitolab.nuib.showcase.BarActionScreen
import com.gamitolab.nuib.showcase.CompactLandscapeScreen
import com.gamitolab.nuib.showcase.Destination
import com.gamitolab.nuib.showcase.PlaceholderFragment
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TitledScreen
import com.gamitolab.nuib.showcase.Trails
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.charts.ChartsWideFragment
import com.gamitolab.nuib.showcase.charts.IntervalChartView
import com.gamitolab.nuib.showcase.instruments.FrameSeries
import com.gamitolab.nuib.showcase.color
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.measure.ConditionsProbe
import com.gamitolab.nuib.showcase.measure.ConditionsView
import com.gamitolab.nuib.showcase.stack
import com.gamitolab.nuib.showcase.surfaces.ButtonStyle
import com.gamitolab.nuib.showcase.surfaces.SurfaceSlot
import com.gamitolab.nuib.showcase.surfaces.TagLabel
import com.gamitolab.nuib.showcase.surfaces.Tone
import com.gamitolab.nuib.showcase.surfaces.add
import com.gamitolab.nuib.showcase.surfaces.addSpacer
import com.gamitolab.nuib.showcase.surfaces.row
import com.gamitolab.nuib.showcase.surfaces.addWrap
import com.gamitolab.nuib.showcase.surfaces.button
import com.gamitolab.nuib.showcase.surfaces.callout
import com.gamitolab.nuib.showcase.surfaces.column
import com.gamitolab.nuib.showcase.surfaces.isDark
import com.gamitolab.nuib.showcase.surfaces.label
import com.gamitolab.nuib.showcase.surfaces.plate
import com.gamitolab.nuib.showcase.surfaces.rounded
import com.gamitolab.showcaseui.TrailList
import nitroui.brownfield.SurfaceFailure
import nitroui.brownfield.SurfaceState

/**
 * Compare: the native list (`RecyclerView`) next to the Nitro UI list (`TrailList`), with the whole-process
 * readouts and the stress controls. One [CompareSettings] drives both lists: the same item count, the same cell kind,
 * the same row height and photos decoded once, the ten trails repeated in order.
 *
 * Linked scroll relies on an unsupported lookup of the list's scroll view inside the surface
 * ([ListScrollLookup]). The lookup runs again after every remount, after `updateProps` and on every layout while
 * the list it holds is gone; while it finds nothing (or the surface is mounting or failed) the screen shows
 * `link-unavailable` as before. "Solo run" and "Start solo runs" push the solo run screen ([SoloRunFragment]).
 */
class CompareFragment : Fragment(), TitledScreen, BarActionScreen, CompactLandscapeScreen {
  override val screenTitle: String get() = Destination.COMPARE.title

  private var slot: SurfaceSlot? = null
  private var adapter: TrailListAdapter? = null
  private var nativeEmpty: View? = null
  private var nativeList: RecyclerView? = null
  private var skeleton: View? = null
  private var conditions: ConditionsView? = null
  private var soloAction: View? = null
  private var link: ScrollLink? = null
  private var linkToggle: LinkToggleView? = null
  private var linkCallout: View? = null
  private var linkLine: View? = null
  private var linkState: TextView? = null
  private var linkNote: View? = null
  /** The lookup found the list at least once in this view's life: the note "unsupported lookup" applies. */
  private var lookupWorked = false
  /** Hosts seen live and hosts whose list the lookup found, for the device check "found after mount every time". */
  private val hostsLive = mutableSetOf<Int>()
  private val hostsFound = mutableSetOf<Int>()
  private var rendered: Triple<Any, Boolean, Boolean>? = null

  private enum class Arrangement { PORTRAIT, LANDSCAPE, WIDE }

  private var arrangement = Arrangement.PORTRAIT
  private var cellSize = TrailList.CellSize.COMPACT
  /** Landscape: the link state in one word in the gutter. */
  private var linkWord: TextView? = null
  /** Wide: the panel beside the lists, and whether it shows the last solo runs. */
  private var panel: FrameLayout? = null
  private var panelResult = false
  /** After a rotation while unlinked: the Nitro UI list's offset, set once the lookup finds the list again. */
  private var pendingReactOffset: Int? = null

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    val settings = CompareSettings.current
    val configuration = resources.configuration
    arrangement = when {
      configuration.screenWidthDp >= ChartsWideFragment.WIDE_DP -> Arrangement.WIDE
      configuration.orientation == Configuration.ORIENTATION_LANDSCAPE -> Arrangement.LANDSCAPE
      else -> Arrangement.PORTRAIT
    }
    // Half-width columns on a phone in portrait take the compact cell; landscape and the tablet have room for the full
    // cell. Both lists always get the same one.
    cellSize = if (arrangement == Arrangement.PORTRAIT) TrailList.CellSize.COMPACT else TrailList.CellSize.FULL
    panelResult = savedInstanceState?.getBoolean(KEY_PANEL_RESULT) ?: false
    val conditions = ConditionsView(context, detail = false)
    val linkCallout = context.callout(null, "Linked scroll is not available in this build. The lists scroll on their own; " +
      "solo runs are started by hand.").apply { contentDescription = "compare.linkUnavailable" }
    val linkState = context.label("", TypeStyle.CAPTION).apply { contentDescription = "compare.linkState" }
    val linkNote = context.label(UNSUPPORTED_LOOKUP, TypeStyle.CAPTION, R.color.nuib_muted).apply {
      contentDescription = "compare.linkLookupNote"
    }
    val linkLine = context.column(2f, linkState, linkNote)

    // Left: the native list. Its frame is inset by the same whole px as the surface's edge on the right, so both lists
    // start at the same pixel row.
    val adapter = TrailListAdapter(Trails.all(context), full = cellSize == TrailList.CellSize.FULL).apply { update(settings.items, settings.cell) }
    val list = RecyclerView(context).apply {
      layoutManager = LinearLayoutManager(context)
      setHasFixedSize(true)
      this.adapter = adapter
      setBackgroundColor(context.color(R.color.nuib_paper))
      contentDescription = "compare.nativeList"
    }
    val empty = emptyText(context).apply { contentDescription = "compare.nativeList.empty" }
    val nativeBody = FrameLayout(context).apply {
      background = context.rounded(R.color.nuib_paper, R.color.nuib_hairline, 10f, 1f)
      val inset = SurfaceSlot.edgePx(context)
      setPadding(inset, inset, inset, inset)
      clipToOutline = true
      addView(list, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
      addView(empty, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }
    val landscape = arrangement == Arrangement.LANDSCAPE
    val nativeColumn = listColumn(context, context.listColumnHeader("native list", Tone.HOST, "RecyclerView",
      if (landscape) ColumnSide.FULL else ColumnSide.START), nativeBody).apply { contentDescription = "compare.nativeColumn" }

    // Right: the TrailList surface, with skeleton rows while it mounts and a host-drawn fallback when it fails.
    val link = ScrollLink(list).apply { onIdle = { describeLink() } }
    // A rotation makes the screen again: keep the link state and the offsets (the settings live in CompareSettings).
    savedInstanceState?.let { state ->
      link.setLinked(state.getBoolean(KEY_LINKED, true))
      val offset = state.getInt(KEY_NATIVE_OFFSET, 0)
      if (offset > 0) {
        val row = context.dp(72f)
        (list.layoutManager as LinearLayoutManager).scrollToPositionWithOffset(offset / row, -(offset % row))
      }
      if (!link.linked) pendingReactOffset = state.getInt(KEY_REACT_OFFSET, 0)
    }
    val slot = SurfaceSlot(context, "TrailList", heightDp = null, showTag = false, fallback = { fallbackContext, failure ->
      fallback(fallbackContext, failure)
    }) { hostContext ->
      val now = CompareSettings.current
      TrailList.view(hostContext, items = now.items.toDouble(), cell = cellKind(now.cell), size = cellSize, colorScheme = scheme(hostContext))
    }
    val skeleton = skeletonRows(context)
    slot.addOverlay(skeleton)
    slot.onState = { state -> stateChanged(state) }
    val reactColumn = listColumn(context, context.listColumnHeader("Nitro UI list", Tone.REACT, "surface TrailList",
      if (landscape) ColumnSide.FULL else ColumnSide.END), slot).apply { contentDescription = "compare.reactColumn" }
    val toggle = LinkToggleView(context) { toggleLink() }.also { linkToggle = it }

    this.slot = slot
    this.adapter = adapter
    this.nativeEmpty = empty
    this.nativeList = list
    this.skeleton = skeleton
    this.conditions = conditions
    this.link = link
    this.linkCallout = linkCallout
    this.linkLine = linkLine
    this.linkState = linkState
    this.linkNote = linkNote
    // The list inside the surface can appear, be replaced or go on any layout pass: look again while it is not held.
    // Registered while attached, on the window's own observer, so it is removed from the same one.
    val watcher = android.view.ViewTreeObserver.OnGlobalLayoutListener { refreshLookup(); this.link?.snapIfApart() }
    list.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
      override fun onViewAttachedToWindow(view: View) = view.viewTreeObserver.addOnGlobalLayoutListener(watcher)
      override fun onViewDetachedFromWindow(view: View) = view.viewTreeObserver.removeOnGlobalLayoutListener(watcher)
    })
    showEmpty(settings.items)
    stateChanged(slot.state)

    val root = when (arrangement) {
      Arrangement.PORTRAIT -> portrait(context, conditions, linkCallout, linkLine, overlaid(context, nativeColumn, reactColumn, toggle))
      Arrangement.LANDSCAPE -> landscape(context, conditions, linkCallout, nativeColumn, reactColumn, toggle)
      Arrangement.WIDE -> wide(context, conditions, linkCallout, linkLine, overlaid(context, nativeColumn, reactColumn, toggle))
    }
    root.setBackgroundColor(context.color(R.color.nuib_page))
    root.contentDescription = "screen.compare"
    return root
  }

  /** The two columns side by side with the link control on the divider, at the top. */
  private fun overlaid(context: Context, nativeColumn: View, reactColumn: View, toggle: View): View {
    val columns = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      addView(nativeColumn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply { marginEnd = context.dp(2f) })
      addView(reactColumn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply { marginStart = context.dp(2f) })
    }
    return FrameLayout(context).apply {
      addView(columns, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
      addView(toggle, FrameLayout.LayoutParams(context.dp(40f), context.dp(40f), Gravity.CENTER_HORIZONTAL or Gravity.TOP).apply {
        topMargin = context.dp(4f)
      })
    }
  }

  /** Phone in portrait: conditions, the link line, the lists, the readouts and the two buttons. */
  private fun portrait(context: Context, conditions: View, linkCallout: View, linkLine: View, lists: View): LinearLayout {
    val readouts = ProcessReadoutsView(context)
    val buttons = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      add(context.button("Stress controls", ButtonStyle.SECONDARY, "compare.stressControls") { openControls() }, 0f, 1f)
      add(context.button("Start solo runs", ButtonStyle.PRIMARY, "compare.startSolo") { openSolo() }, 12f, 1f)
    }
    val side = context.dp(16f)
    return LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(0, context.dp(8f), 0, context.dp(12f))
      fun margins(top: Float) = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
        setMargins(side, context.dp(top), side, 0)
      }
      addView(conditions, margins(0f))
      addView(linkCallout, margins(12f))
      addView(linkLine, margins(12f))
      // The lists take the height left, so each list is bounded and a RecyclerView of 10,000 rows binds only what shows.
      addView(lists, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f).apply { topMargin = context.dp(12f) })
      addView(readouts, margins(12f))
      addView(buttons, margins(12f))
    }
  }

  /**
   * Phone in landscape: the conditions on top, then the two lists filling the height with a gutter between
   * them holding the link control, the link state in a word, and the whole-process readouts in one column. Stress
   * controls and solo runs stay in reach through "Solo run" in the top app bar; the design draws no buttons here.
   */
  private fun landscape(context: Context, conditions: View, linkCallout: View, nativeColumn: View, reactColumn: View, toggle: View): LinearLayout {
    val word = context.label("", TypeStyle.CAPTION).apply {
      gravity = Gravity.CENTER_HORIZONTAL
      contentDescription = "compare.linkWord"
    }
    linkWord = word
    val gutterContent = context.column(6f).apply {
      gravity = Gravity.CENTER_HORIZONTAL
      addView(toggle, LinearLayout.LayoutParams(context.dp(40f), context.dp(40f)).apply { gravity = Gravity.CENTER_HORIZONTAL })
      add(word, 4f)
      add(ProcessReadoutsView(context, ProcessReadoutsView.Layout.GUTTER), 8f)
    }
    val gutter = ScrollView(context).apply {
      isVerticalScrollBarEnabled = false
      addView(gutterContent, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
    val columns = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      addView(nativeColumn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f))
      addView(gutter, LinearLayout.LayoutParams(context.dp(96f), ViewGroup.LayoutParams.MATCH_PARENT).apply {
        marginStart = context.dp(6f)
        marginEnd = context.dp(6f)
      })
      addView(reactColumn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f))
    }
    val side = context.dp(16f)
    return LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(side, context.dp(6f), side, context.dp(8f))
      addView(conditions, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
      addView(linkCallout, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
        topMargin = context.dp(6f)
      })
      addView(columns, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f).apply { topMargin = context.dp(6f) })
    }
  }

  /**
   * At least [ChartsWideFragment.WIDE_DP] dp wide: the conditions across the top, the two lists, and a panel
   * beside them with the live readouts and the settings in force, or the result of the last solo runs from
   * [SoloRunStore].
   */
  private fun wide(context: Context, conditions: View, linkCallout: View, linkLine: View, lists: View): LinearLayout {
    val panel = FrameLayout(context).apply {
      background = context.rounded(R.color.nuib_paper, R.color.nuib_hairline, 14f, 1.5f)
      contentDescription = "compare.panel"
    }
    this.panel = panel
    renderPanel()
    SoloRunStore.observe(soloObserver)
    val row = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      addView(lists, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f))
      addView(panel, LinearLayout.LayoutParams(context.dp(440f), ViewGroup.LayoutParams.MATCH_PARENT).apply { marginStart = context.dp(26f) })
    }
    val side = context.dp(24f)
    return LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(side, context.dp(8f), side, context.dp(24f))
      addView(conditions, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
      addView(linkCallout, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
        topMargin = context.dp(8f)
      })
      addView(linkLine, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
        topMargin = context.dp(8f)
      })
      addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f).apply { topMargin = context.dp(12f) })
    }
  }

  private val soloObserver: () -> Unit = { if (panelResult) renderPanel() }

  /** The tablet panel: "Both lists on screen" (readouts, settings, actions) or "Last solo runs, per side". */
  private fun renderPanel() {
    val panel = panel ?: return
    val context = panel.context
    panel.removeAllViews()
    val content = if (panelResult) resultPanel(context) else livePanel(context)
    content.setPadding(context.dp(24f), context.dp(24f), context.dp(24f), context.dp(24f))
    panel.addView(ScrollView(context).apply {
      addView(content, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
  }

  private fun livePanel(context: Context): LinearLayout {
    val settings = CompareSettings.current
    val rows = context.column(0f).apply {
      background = context.rounded(R.color.nuib_paper, R.color.nuib_hairline, 12f, 1f)
      setPadding(context.dp(14f), context.dp(8f), context.dp(14f), context.dp(8f))
      addWrap(TagLabel(context, "stress settings in force", Tone.MUTED, filled = false))
      listOf("Items" to thousands(settings.items), "Cell" to settings.cell.title, "Scroll speed" to settings.speed.title,
        "Run length" to "${settings.runLengthS} s").forEach { (name, value) ->
        add(context.row(8f, context.label(name, TypeStyle.CALLOUT, R.color.nuib_muted)).apply {
          addSpacer()
          add(context.label(value, TypeStyle.NUMBER_SMALL))
          minimumHeight = context.dp(36f)
          contentDescription = "compare.panel.setting $name $value"
        }, 4f)
      }
    }
    return context.column(16f,
      context.label("Both lists on screen", TypeStyle.TITLE),
      ProcessReadoutsView(context),
      rows,
    ).apply {
      contentDescription = "compare.panel.live"
      add(context.button("Start solo runs", ButtonStyle.PRIMARY, "compare.startSolo") { openSolo() }, 16f)
      addWrap(context.button("Show last solo runs", ButtonStyle.GHOST, "compare.panel.showResult") {
        panelResult = true
        renderPanel()
      }, 4f)
      addWrap(context.button("Stress controls", ButtonStyle.GHOST, "compare.stressControls") { openControls() }, 0f)
    }
  }

  private fun resultPanel(context: Context): LinearLayout {
    val content = context.column(12f)
    content.contentDescription = "compare.panel.result"
    content.addWrap(context.row(10f, TagLabel(context, "solo run", Tone.INK), context.label("Last solo runs, per side", TypeStyle.TITLE)))
    val series = SoloRunStore.last
    if (series == null) {
      content.add(context.label("No solo runs yet. Start solo runs to record them.", TypeStyle.CALLOUT, R.color.nuib_muted), 12f)
    } else {
      val native = series.pooled(SoloRunStore.Side.NATIVE)
      val react = series.pooled(SoloRunStore.Side.REACT)
      val nativeRuns = series.runs(SoloRunStore.Side.NATIVE)
      val reactRuns = series.runs(SoloRunStore.Side.REACT)
      content.add(context.percentileTable(native, react), 12f)
      val index = FrameSeries.middleRunIndex(minOf(nativeRuns.size, reactRuns.size)) ?: 0
      val lines = listOf(nativeRuns.getOrNull(index), reactRuns.getOrNull(index)).map { run ->
        run?.let { FrameSeries.segments(it.frames.vsyncMs, it.frames.totalsMs, it.frames.deadlinesMs, it.frames.periodsMs, it.frames.intendedMs, it.framesDue) }
      }
      val chart = IntervalChartView(context).apply {
        show(lines[0], lines[1], nativeRuns.getOrNull(index)?.frames?.periodsMs?.firstOrNull(), series.settings.runLengthS.toDouble())
        contentDescription = "compare.panel.chart run ${index + 1} of ${nativeRuns.size}"
      }
      content.add(context.label("Run ${index + 1} of ${nativeRuns.size} · ${series.settings.runLengthS} s scroll", TypeStyle.CAPTION), 12f)
      content.addView(chart, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, context.dp(150f)).apply { topMargin = context.dp(4f) })
      content.add(context.soloChartCaption(native.frames, react.frames, nativeRuns.size, series.usesDeadlineMetric), 12f)
      if (!series.conditions.isRepresentative) content.add(ConditionsView(context, detail = false).apply { show(series.conditions) }, 8f)
    }
    content.add(context.button("Run again", ButtonStyle.PRIMARY, "compare.panel.runAgain") { openSolo() }, 16f)
    content.addWrap(context.button("Show live readouts", ButtonStyle.GHOST, "compare.panel.showLive") {
      panelResult = false
      renderPanel()
    }, 4f)
    return content
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    val link = link ?: return
    outState.putBoolean(KEY_LINKED, link.linked)
    outState.putInt(KEY_NATIVE_OFFSET, nativeList?.computeVerticalScrollOffset() ?: 0)
    outState.putInt(KEY_REACT_OFFSET, link.react?.computeVerticalScrollOffset() ?: 0)
    outState.putBoolean(KEY_PANEL_RESULT, panelResult)
  }

  /** The conditions can change while the app runs (Battery Saver, heat), so they are read each time the screen shows. */
  override fun onResume() {
    super.onResume()
    conditions?.show(ConditionsProbe.current(requireActivity()))
  }

  override fun onHiddenChanged(hidden: Boolean) {
    super.onHiddenChanged(hidden)
    if (!hidden && isResumed) conditions?.show(ConditionsProbe.current(requireActivity()))
  }

  /** The view goes for good or for a configuration change: close the host; a new one is made with the view. */
  override fun onDestroyView() {
    SoloRunStore.removeObserver(soloObserver)
    panel = null
    linkWord = null
    rendered = null
    link?.release()
    link = null
    linkToggle = null
    linkCallout = null
    linkLine = null
    linkState = null
    linkNote = null
    slot?.let { if (it.host != null) it.close() }
    slot = null
    adapter = null
    nativeEmpty = null
    nativeList = null
    skeleton = null
    conditions = null
    super.onDestroyView()
  }

  /**
   * "Solo run" in the top app bar. On a phone in landscape the bottom navigation is hidden and the design draws no
   * buttons under the lists, so the bar also carries "Stress".
   */
  override fun barAction(context: Context): View = soloAction ?: run {
    val solo = context.button("Solo run", ButtonStyle.GHOST, "compare.soloRun") { openSolo() }
    val configuration = resources.configuration
    val phoneLandscape = configuration.orientation == Configuration.ORIENTATION_LANDSCAPE &&
      configuration.screenWidthDp < ChartsWideFragment.WIDE_DP
    if (phoneLandscape) {
      context.row(4f, context.button("Stress", ButtonStyle.GHOST, "compare.stress") { openControls() }, solo).apply {
        contentDescription = "compare.barActions"
      }
    } else {
      solo
    }
  }.also { soloAction = it }

  /** Applies [CompareSettings.current] to both lists: `updateProps` on the surface, a reload of the native list. */
  fun applySettings() {
    val settings = CompareSettings.current
    slot?.update(TrailList.props(items = settings.items.toDouble(), cell = cellKind(settings.cell), size = cellSize, colorScheme = scheme(requireContext())))
    adapter?.update(settings.items, settings.cell)
    showEmpty(settings.items)
    if (!panelResult) renderPanel()
    // A new data source can mean a new list inside the surface, and resets its offset: look again, then snap.
    nativeList?.post { refreshLookup(); link?.takeIf { it.linked }?.snap(); renderLink() }
  }

  /** Pushes a "not built yet" screen on the Compare stack. */
  fun openPlaceholder(tag: String, title: String, summary: String) {
    stack?.push(PlaceholderFragment.screen(tag, title, summary))
  }

  private fun openSolo() {
    stack?.push(SoloRunFragment())
  }

  private fun openControls() {
    if (childFragmentManager.findFragmentByTag(SHEET) == null) StressControlsSheet().show(childFragmentManager, SHEET)
  }

  private fun showEmpty(items: Int) {
    nativeEmpty?.visibility = if (items == 0) View.VISIBLE else View.GONE
    nativeList?.visibility = if (items == 0) View.INVISIBLE else View.VISIBLE
  }

  private fun stateChanged(state: SurfaceState) {
    val mounting = state == SurfaceState.Described || state == SurfaceState.Mounting
    skeleton?.visibility = if (mounting) View.VISIBLE else View.GONE
    if (state == SurfaceState.Live) slot?.host?.let { hostsLive += System.identityHashCode(it) }
    refreshLookup()
  }

  /** Runs the lookup when the list held is no longer attached under the live host; drops it otherwise. */
  private fun refreshLookup() {
    val slot = slot ?: return
    val link = link ?: return
    val host = slot.host
    if (slot.state != SurfaceState.Live || host == null) {
      link.attach(null)
    } else if (!ListScrollLookup.isCurrent(link.react, host) || !drivable(link.react)) {
      // A list that reports no scroll range while its rows overflow cannot be linked: link-unavailable.
      val found = ListScrollLookup.find(host)?.takeIf { drivable(it) }
      link.attach(found)
      if (found != null) {
        pendingReactOffset?.let { offset -> if (!link.linked) ListScrollLookup.scrollTo(found, offset) }
        pendingReactOffset = null
        lookupWorked = true
        hostsFound += System.identityHashCode(host)
      }
      describeLink()
    }
    renderLink()
  }

  private fun drivable(list: androidx.recyclerview.widget.RecyclerView?): Boolean =
    list != null && ListScrollLookup.isDrivable(list, CompareSettings.current.items, requireContext().dp(72f))

  private fun toggleLink() {
    val link = link ?: return
    link.setLinked(!link.linked)
    renderLink()
  }

  private enum class LinkMode { LINKED, UNLINKED, EMPTY, MOUNTING, FAILED, UNAVAILABLE }

  private fun linkMode(): LinkMode {
    val link = link ?: return LinkMode.UNAVAILABLE
    return when (slot?.state) {
      SurfaceState.Described, SurfaceState.Mounting -> LinkMode.MOUNTING
      SurfaceState.Live -> when {
        CompareSettings.current.items == 0 && lookupWorked -> LinkMode.EMPTY
        link.react == null -> LinkMode.UNAVAILABLE
        link.linked -> LinkMode.LINKED
        else -> LinkMode.UNLINKED
      }
      else -> LinkMode.FAILED
    }
  }

  /** The link control, the state line or the `link-unavailable` callout, and the lookup note. */
  private fun renderLink() {
    val mode = linkMode()
    val linked = link?.linked ?: false
    // Called on every layout pass: change views only when something changed, or setting text would lay out again.
    val key = Triple(mode, linked, lookupWorked)
    if (key == rendered) return
    rendered = key
    linkToggle?.show(when (mode) {
      LinkMode.LINKED -> LinkToggleView.State.LINKED
      LinkMode.UNLINKED -> LinkToggleView.State.UNLINKED
      LinkMode.EMPTY -> if (linked) LinkToggleView.State.LINKED else LinkToggleView.State.UNLINKED
      else -> LinkToggleView.State.DISABLED
    })
    linkCallout?.visibility = if (mode == LinkMode.UNAVAILABLE) View.VISIBLE else View.GONE
    linkLine?.visibility = if (mode == LinkMode.UNAVAILABLE) View.GONE else View.VISIBLE
    linkState?.text = when (mode) {
      LinkMode.LINKED -> "Linked. One gesture scrolls both lists."
      LinkMode.UNLINKED -> "Unlinked. Each list scrolls on its own."
      LinkMode.EMPTY -> if (linked) "Linked. Nothing to scroll while Items is 0." else "Unlinked. Each list scrolls on its own."
      LinkMode.MOUNTING -> "Waiting for TrailList to mount. The native list is ready."
      LinkMode.FAILED -> "Link off. Only the native list scrolls."
      LinkMode.UNAVAILABLE -> ""
    }
    linkNote?.visibility = if (lookupWorked && mode in setOf(LinkMode.LINKED, LinkMode.UNLINKED, LinkMode.EMPTY)) View.VISIBLE else View.GONE
    linkWord?.text = when (mode) {
      LinkMode.LINKED -> "linked"
      LinkMode.UNLINKED -> "unlinked"
      LinkMode.EMPTY -> if (linked) "linked" else "unlinked"
      LinkMode.MOUNTING -> "waiting"
      LinkMode.FAILED -> "link off"
      LinkMode.UNAVAILABLE -> "unavailable"
    }
    describeLink()
  }

  /**
   * For the device check: the link state, whether the lookup holds a list, how many live hosts it found, and both
   * offsets in px, in the content description of the state line (refreshed when a list comes to rest).
   */
  private fun describeLink() {
    val link = link ?: return
    val react = link.react
    val lookup = if (react != null) {
      "found ${react.javaClass.simpleName} (${react.layoutManager?.javaClass?.simpleName}, range ${ListScrollLookup.range(react)})"
    } else {
      "not found"
    }
    val description = "compare.linkState ${linkMode().name.lowercase()} · lookup $lookup · " +
      "hosts found ${hostsFound.size} of ${hostsLive.size} · offsets native ${nativeList?.computeVerticalScrollOffset() ?: 0} " +
      "react ${react?.computeVerticalScrollOffset() ?: "none"} · first row top px native ${firstRowTop(nativeList)} " +
      "react ${firstRowTop(react)}"
    linkState?.contentDescription = description
    linkWord?.contentDescription = description.replaceFirst("compare.linkState", "compare.linkWord")
  }

  /**
   * The screen y, in px, of the top of the first row a list draws, for the device check that the two lists line up:
   * at the same offset both numbers must be equal.
   */
  private fun firstRowTop(list: RecyclerView?): String {
    val row = list?.getChildAt(0) ?: return "none"
    val at = IntArray(2)
    row.getLocationOnScreen(at)
    return at[1].toString()
  }

  private fun cellKind(cell: CompareSettings.Cell) = if (cell == CompareSettings.Cell.IMAGE) TrailList.CellKind.IMAGE else TrailList.CellKind.TEXT

  private fun scheme(context: Context) = if (context.isDark) TrailList.ColorScheme.DARK else TrailList.ColorScheme.LIGHT

  /** A column of the design: its header (tag and caption) above the list. */
  private fun listColumn(context: Context, header: View, body: View): LinearLayout = LinearLayout(context).apply {
    orientation = LinearLayout.VERTICAL
    addView(header, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, context.dp(ListColumns.HEADER_DP)))
    addView(body, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
  }

  /** "No trails. Set Items above 0.", the text the React list renders for Items 0, drawn by the native column. */
  private fun emptyText(context: Context): TextView = context.label("No trails. Set Items above 0.", TypeStyle.CAPTION, R.color.nuib_muted).apply {
    gravity = Gravity.CENTER
    setPadding(context.dp(16f), context.dp(16f), context.dp(16f), context.dp(16f))
    setBackgroundColor(context.color(R.color.nuib_paper))
  }

  /** Skeleton rows over the surface while it mounts: a tile and two bars per 72 dp row. */
  private fun skeletonRows(context: Context): View = LinearLayout(context).apply {
    orientation = LinearLayout.VERTICAL
    setBackgroundColor(context.color(R.color.nuib_paper))
    contentDescription = "compare.reactColumn.mounting"
    repeat(12) {
      val texts = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        addView(bar(context), LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, context.dp(14f)))
        addView(bar(context), LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, context.dp(12f)).apply {
          topMargin = context.dp(6f)
          marginEnd = context.dp(40f)
        })
      }
      addView(LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(context.dp(8f), 0, context.dp(16f), 0)
        addView(bar(context, 8f), LinearLayout.LayoutParams(context.dp(40f), context.dp(40f)))
        addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = context.dp(8f) })
      }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, context.dp(72f)))
    }
  }

  private fun bar(context: Context, radius: Float = 4f) = View(context).apply { background = context.rounded(R.color.nuib_hairline, null, radius) }

  /** The host-drawn fallback of the right column: the cause, a line, and Retry. The native list stays. */
  private fun fallback(context: Context, failure: SurfaceFailure): View {
    val content = context.column(4f).apply {
      addWrap(TagLabel(context, "native fallback", Tone.HOST))
      add(context.label("TrailList failed", TypeStyle.HEADING, R.color.nuib_risk_deep), 6f)
      add(context.label(failure.cause.serialized, TypeStyle.CAPTION).apply { typeface = Typeface.MONOSPACE }, 2f)
      add(context.label("Drawn by the host. The rest of the app carries on.", TypeStyle.CAPTION, R.color.nuib_muted), 4f)
    }
    return context.column(12f).apply {
      add(context.plate(content, R.color.nuib_risk_fill, R.color.nuib_risk, 12f), 0f)
      addWrap(context.button("Retry", ButtonStyle.PRIMARY, "compare.retry") { slot?.retry() }, 12f)
      setBackgroundColor(context.color(R.color.nuib_paper))
      setPadding(context.dp(8f), context.dp(12f), context.dp(8f), context.dp(12f))
      contentDescription = "compare.reactColumn.failed"
    }
  }

  companion object {
    private const val SHEET = "stressControls"
    private const val KEY_LINKED = "linked"
    private const val KEY_NATIVE_OFFSET = "nativeOffset"
    private const val KEY_REACT_OFFSET = "reactOffset"
    private const val KEY_PANEL_RESULT = "panelResult"
    const val UNSUPPORTED_LOOKUP = "Linked through an unsupported lookup of the list's scroll view."
  }
}
