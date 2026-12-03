package dev.nitroui.brownfield.viewer

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import nitroui.brownfield.SurfaceHostView

/**
 * The test frames: the same surface as a screen, as a block with adjustable width and height, and as a list cell.
 */
enum class TestFrame(val title: String) {
  SCREEN("Screen"),
  BLOCK("Block"),
  CELL("List cell");

  val tag: String
    get() = name.lowercase()
}

/** One surface: its frame, the presets, the props form and Apply (mirror of the iOS viewer's `SurfaceScreen`). */
class SurfaceActivity : AppCompatActivity() {
  lateinit var entry: SurfaceEntry
    private set
  lateinit var session: SurfaceSession
    private set
  lateinit var form: PropsForm
    private set
  var frame = TestFrame.BLOCK
    private set
  /** Block size in dp (the iOS viewer's points). */
  var blockWidth = 320
    private set
  var blockHeight = 180
    private set
  var rows = 4
    private set
  private var preset: String? = null
  private lateinit var frameContainer: LinearLayout
  private lateinit var factsHosts: TextView
  private lateinit var factsIds: TextView
  private lateinit var factsStates: TextView
  private lateinit var appliedLabel: TextView
  private lateinit var errorsLabel: TextView
  private lateinit var sessionError: TextView
  private val presetButtons = mutableMapOf<String, TextView>()

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val name = requireNotNull(intent.getStringExtra(EXTRA_NAME)) { "SurfaceActivity needs $EXTRA_NAME" }
    entry = ViewerData.load(this).data.surfaces.firstOrNull { it.name == name } ?: SurfaceEntry.empty(name)
    title = name
    session = SurfaceSessions.obtain(entry)
    form = PropsForm(entry, session.applied)

    val column = Ui.column(this, 16)
    factsHosts = Ui.caption(this, "", "viewer.hosts")
    factsIds = Ui.caption(this, "", "viewer.hosts.ids")
    factsStates = Ui.caption(this, "", "viewer.hosts.states")

    val (frameCard, frameContent) = Ui.card(this, "Frame")
    val picker = RadioGroup(this).apply { orientation = RadioGroup.HORIZONTAL; tag = "viewer.frame" }
    for (option in TestFrame.entries) {
      val button = RadioButton(this).apply { id = View.generateViewId(); text = option.title; tag = "viewer.frame.${option.tag}" }
      picker.addView(button)
      if (option == frame) button.isChecked = true
      button.setOnCheckedChangeListener { _, checked -> if (checked) selectFrame(option) }
    }
    frameContent.addView(picker)
    frameContainer = Ui.column(this)
    frameContent.addView(frameContainer)
    column.addView(frameCard, Ui.matchWidth())

    if (entry.presets.isNotEmpty()) {
      val (card, content) = Ui.card(this, "Presets")
      for (item in entry.presets) {
        val button = Ui.button(this, item.name, "preset.${item.name}") {
          form.load(item.props)
          preset = item.name
          updatePresetMarks()
          apply()
        }
        presetButtons[item.name] = button
        content.addView(button, Ui.matchWidth())
      }
      column.addView(card, Ui.matchWidth(top = Ui.dp(this, 16)))
    }

    val (propsCard, props) = Ui.card(this, "Props")
    if (form.fields.isEmpty()) props.addView(Ui.text(this, "No props"))
    for (field in form.fields) props.addView(FieldViews.build(this, field), Ui.matchWidth(top = Ui.dp(this, 6)))
    props.addView(Ui.button(this, "Apply", "viewer.apply") { apply() }, Ui.matchWidth(top = Ui.dp(this, 8)))
    errorsLabel = Ui.text(this, "", 12f, "viewer.form.errors", color = Color.RED)
    sessionError = Ui.text(this, "", 12f, "viewer.error", color = Color.RED)
    props.addView(errorsLabel)
    props.addView(sessionError)
    column.addView(propsCard, Ui.matchWidth(top = Ui.dp(this, 16)))

    val (appliedCard, applied) = Ui.card(this, "Applied props")
    appliedLabel = Ui.text(this, "", 12f, "viewer.props.json").apply { typeface = android.graphics.Typeface.MONOSPACE }
    applied.addView(appliedLabel)
    column.addView(appliedCard, Ui.matchWidth(top = Ui.dp(this, 16)))
    column.setPadding(column.paddingLeft, column.paddingTop, column.paddingRight, Ui.dp(this, 72))

    Ui.setContent(this, ScrollView(this).apply { tag = "viewer.scroll"; addView(column) })
    session.onChange = { refresh() }
    showFrame()
    refresh()
  }

  override fun onDestroy() {
    if (isFinishing) {
      session.onChange = null
      SurfaceSessions.remove(entry.name)
    }
    super.onDestroy()
  }

  fun selectFrame(next: TestFrame) {
    if (next == frame) return
    frame = next
    showFrame()
  }

  fun setBlockSize(width: Int, height: Int) {
    blockWidth = width.coerceIn(80, 1000)
    blockHeight = height.coerceIn(40, 1000)
    showFrame(rebuild = false)
  }

  fun setRows(count: Int) {
    rows = count.coerceIn(1, 12)
    showFrame()
  }

  /** Applies the form's props to every open host, or shows why it cannot. */
  fun apply() {
    when (val result = form.props()) {
      is PropsForm.Result.Props -> {
        errorsLabel.text = ""
        session.apply(result.props)
      }
      is PropsForm.Result.Errors -> errorsLabel.text = result.messages.joinToString("\n")
    }
  }

  private fun refresh() {
    val ids = session.openHostIds
    factsHosts.text = "Hosts ${ids.size} · mounts ${ids.joinToString(",") { (session.mounts[it] ?: 0).toString() }}"
    factsIds.text = "Ids ${ids.joinToString(",") { it.take(8) }}"
    factsStates.text = "States ${ids.joinToString(",") { session.states[it] ?: "?" }}"
    appliedLabel.text = jsonText(session.applied)
    sessionError.text = session.error ?: ""
  }

  private fun updatePresetMarks() {
    for ((name, button) in presetButtons) button.text = if (name == preset) "$name ✓" else name
  }

  // Frames

  private var blockHost: SurfaceHostView? = null
  private var blockSizeLabel: TextView? = null
  private var widthLabel: TextView? = null
  private var heightLabel: TextView? = null

  /** Shows the current frame. `rebuild = false` only resizes the block's host (same host, no remount). */
  private fun showFrame(rebuild: Boolean = true) {
    if (!rebuild && frame == TestFrame.BLOCK && blockHost != null) {
      blockHost!!.layoutParams = FrameLayout.LayoutParams(Ui.dp(this, blockWidth), Ui.dp(this, blockHeight), Gravity.CENTER_HORIZONTAL)
      blockSizeLabel?.text = sizeText()
      widthLabel?.text = "Width $blockWidth"
      heightLabel?.text = "Height $blockHeight"
      return
    }
    // Every host of the previous layout closes: a ListView keeps its rows' views, so the switch closes them explicitly.
    session.closeHosts()
    frameContainer.removeAllViews()
    blockHost = null
    when (frame) {
      TestFrame.SCREEN -> {
        frameContainer.addView(Ui.button(this, "Open full screen", "viewer.screen.open") {
          startActivity(Intent(this, ScreenActivity::class.java).putExtra(SurfaceActivity.EXTRA_NAME, entry.name))
        })
        frameContainer.addView(Ui.caption(this, "A SurfaceFragment shown full screen in its own Activity."))
      }
      TestFrame.BLOCK -> {
        frameContainer.addView(sizeControl("Width", "viewer.block.width", { blockWidth }, 80, 1000) { setBlockSize(it, blockHeight) }.also { widthLabel = it.second }.first)
        frameContainer.addView(sizeControl("Height", "viewer.block.height", { blockHeight }, 40, 1000) { setBlockSize(blockWidth, it) }.also { heightLabel = it.second }.first)
        val holder = FrameLayout(this).apply {
          tag = "viewer.block.holder"
          background = GradientDrawable().apply { setStroke(Ui.dp(this@SurfaceActivity, 1), Color.argb(150, 33, 150, 243)) }
        }
        val host = makeHost(TestFrame.BLOCK.tag)
        if (host != null) {
          host.tag = "viewer.block"
          holder.addView(host, FrameLayout.LayoutParams(Ui.dp(this, blockWidth), Ui.dp(this, blockHeight), Gravity.CENTER_HORIZONTAL))
          blockHost = host
        }
        frameContainer.addView(holder, Ui.matchWidth())
        blockSizeLabel = Ui.caption(this, sizeText(), "viewer.block.size")
        frameContainer.addView(blockSizeLabel)
        addFacts()
      }
      TestFrame.CELL -> {
        val stepper = Ui.row(this)
        stepper.addView(Ui.button(this, "−", "viewer.cells.rows.minus") { setRows(rows - 1) })
        stepper.addView(Ui.text(this, "Rows $rows", tag = "viewer.cells.rows").apply { gravity = Gravity.CENTER_VERTICAL })
        stepper.addView(Ui.button(this, "+", "viewer.cells.rows.plus") { setRows(rows + 1) })
        frameContainer.addView(stepper)
        // One host per row, each with its own descriptor id; the rows are cells of a native ListView.
        val list = ListView(this).apply { tag = "viewer.cells"; adapter = CellAdapter(rows) }
        frameContainer.addView(list, Ui.matchWidth(rows * (Ui.dp(this, CELL_HEIGHT_DP) + 1)))
        addFacts()
      }
    }
    refresh()
  }

  private fun addFacts() {
    for (label in listOf(factsHosts, factsIds, factsStates)) {
      (label.parent as? ViewGroup)?.removeView(label)
      frameContainer.addView(label)
    }
  }

  private fun sizeText() = "Host size $blockWidth × $blockHeight dp · content size: not reported by the public API"

  /** A label, − and + (20 dp steps) and a slider for the block's width or height. */
  private fun sizeControl(title: String, tag: String, value: () -> Int, min: Int, max: Int, set: (Int) -> Unit): Pair<View, TextView> {
    val row = Ui.row(this).apply { gravity = Gravity.CENTER_VERTICAL }
    val label = Ui.text(this, "$title ${value()}", 14f, "$tag.label")
    row.addView(label, LinearLayout.LayoutParams(Ui.dp(this, 96), ViewGroup.LayoutParams.WRAP_CONTENT))
    row.addView(Ui.button(this, "−", "$tag.minus") { set(value() - 20) })
    val slider = SeekBar(this).apply {
      this.tag = tag
      this.max = (max - min) / 10
      progress = (value() - min) / 10
      setOnSeekBarChangeListener(
        object : SeekBar.OnSeekBarChangeListener {
          override fun onProgressChanged(bar: SeekBar?, progress: Int, fromUser: Boolean) {
            if (fromUser) set(min + progress * 10)
          }

          override fun onStartTrackingTouch(bar: SeekBar?) {}

          override fun onStopTrackingTouch(bar: SeekBar?) {}
        }
      )
    }
    row.addView(slider, Ui.weighted())
    row.addView(Ui.button(this, "+", "$tag.plus") { set(value() + 20) })
    return row to label
  }

  /** A `SurfaceHostView`, the library's embedded host, opened from a restored descriptor. */
  fun makeHost(frameTag: String): SurfaceHostView? {
    val descriptor = session.makeDescriptor() ?: return null
    val host = SurfaceHostView(this, descriptor)
    host.listener = session.listener(frameTag)
    host.fallbackViewFactory = { context, failure -> TextView(context).apply { text = "${entry.name} failed to mount: ${failure.message}"; gravity = Gravity.CENTER } }
    session.register(host, frameTag)
    return host
  }

  /** The list-cell frame's rows: one host each, kept for the row (all rows are on screen, nothing is recycled). */
  private inner class CellAdapter(private val count: Int) : BaseAdapter() {
    private val cells = arrayOfNulls<View>(count)

    override fun getCount() = count

    override fun getItem(position: Int): Any = position

    override fun getItemId(position: Int) = position.toLong()

    override fun getView(position: Int, convertView: View?, parent: ViewGroup): View =
      cells[position] ?: cell(this@SurfaceActivity, position).also { cells[position] = it }

    private fun cell(context: Context, position: Int): View {
      val holder = FrameLayout(context).apply { tag = "viewer.cell.$position" }
      holder.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(context, CELL_HEIGHT_DP))
      makeHost(TestFrame.CELL.tag)?.let { holder.addView(it, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)) }
      return holder
    }
  }

  companion object {
    const val EXTRA_NAME = "dev.nitroui.brownfield.viewer.surface"
    const val CELL_HEIGHT_DP = 120
  }
}
