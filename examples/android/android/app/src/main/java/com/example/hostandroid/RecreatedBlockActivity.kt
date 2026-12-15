package com.example.hostandroid

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import com.gamitolab.hostui.Note
import nitroui.brownfield.SurfaceDescriptor
import nitroui.brownfield.SurfaceHost
import nitroui.brownfield.SurfaceHostListener
import nitroui.brownfield.SurfaceHostView
import nitroui.brownfield.SurfaceState
import nitroui.brownfield.SurfaceTimings

/**
 * A native screen that the system re-creates (rotation, night mode, a locale change), with the three ways an app
 * builds an embedded block again:
 *
 * - [Mode.FRESH]: a new descriptor in every `onCreate`, which is a new surface each time.
 * - [Mode.KEPT]: the descriptor is kept in the saved state, so the new block is the same surface.
 * - [Mode.LATE]: the descriptor is kept too, but the block is built only when "Show block" is tapped.
 */
class RecreatedBlockActivity : AppCompatActivity(), SurfaceHostListener {
  enum class Mode { FRESH, KEPT, LATE }

  var block: SurfaceHostView? = null
    private set
  private lateinit var column: LinearLayout
  private lateinit var stateLabel: TextView
  private var descriptor: SurfaceDescriptor? = null

  private val mode: Mode
    get() = Mode.valueOf(checkNotNull(intent.getStringExtra(EXTRA_MODE)))

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    column = Ui.column(this)
    stateLabel = Ui.text(this, "Block: none", 14f)
    column.addView(stateLabel)
    if (mode != Mode.FRESH) descriptor = savedInstanceState?.getBundle(KEY_DESCRIPTOR)?.let(SurfaceDescriptor::fromBundle)
    val firstCreation = savedInstanceState == null
    if (mode == Mode.LATE && !firstCreation) {
      column.addView(Ui.button(this, "Show block") { button ->
        column.removeView(button)
        showBlock()
      })
    } else {
      showBlock()
    }
    setContentView(Ui.screen(this, column, "Re-created screen") { finish() }.first)
  }

  private fun showBlock() {
    val descriptor = descriptor ?: Note.descriptor(title = "Re-created block").also { if (mode != Mode.FRESH) descriptor = it }
    val block = SurfaceHostView(this, descriptor)
    // The screen keeps the descriptor itself, or wants a new surface: the view saves nothing.
    block.isSaveEnabled = false
    block.listener = this
    this.block = block
    column.addView(block, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(this, 220)))
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    descriptor?.let { outState.putBundle(KEY_DESCRIPTOR, it.toBundle()) }
  }

  override fun onSurfaceStateChanged(host: SurfaceHost, state: SurfaceState) {
    SurfaceLog.onSurfaceStateChanged(host, state)
    // An earlier block of this screen can still report: only the block on screen changes the label.
    if (host === block) stateLabel.text = "Block: ${Ui.describe(state)}"
  }

  override fun onSurfaceTimings(host: SurfaceHost, timings: SurfaceTimings) = SurfaceLog.onSurfaceTimings(host, timings)

  companion object {
    private const val EXTRA_MODE = "mode"
    private const val KEY_DESCRIPTOR = "descriptor"

    fun intent(context: Context, mode: Mode): Intent =
      Intent(context, RecreatedBlockActivity::class.java).putExtra(EXTRA_MODE, mode.name)
  }
}
