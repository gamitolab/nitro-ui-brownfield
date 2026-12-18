package com.example.hostandroid

import android.os.Bundle
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import com.gamitolab.hostui.Counter
import nitroui.brownfield.contract.ContractException
import nitroui.brownfield.contract.Contracts
import nitroui.brownfield.contract.CounterReport
import nitroui.brownfield.SurfaceHost
import nitroui.brownfield.SurfaceHostListener
import nitroui.brownfield.SurfaceHostView
import nitroui.brownfield.SurfaceState
import nitroui.brownfield.SurfaceTimings

/** A native screen that embeds a React block; its native stepper changes the block's props. */
class EmbeddedBlockActivity : AppCompatActivity(), SurfaceHostListener {
  private var count = 0
  lateinit var block: SurfaceHostView
    private set
  private lateinit var countLabel: TextView
  private lateinit var stateLabel: TextView
  lateinit var answerLabel: TextView
    private set

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    count = savedInstanceState?.getInt(KEY_COUNT) ?: 0
    val column = Ui.column(this)
    column.addView(Ui.text(this, "Native screen", 22f))
    val stepper = LinearLayout(this)
    stepper.orientation = LinearLayout.HORIZONTAL
    stepper.addView(Ui.button(this, "−") { setCount(count - 1) })
    countLabel = Ui.text(this, "", 18f)
    stepper.addView(countLabel)
    stepper.addView(Ui.button(this, "+") { setCount(count + 1) })
    column.addView(stepper)
    stateLabel = Ui.text(this, "Block: described", 14f)
    column.addView(stateLabel)
    // The descriptor's props are the screen's state. After process death the block restores its own
    // saved descriptor (same id, latest props), so this fresh descriptor is replaced.
    block = Counter.view(this, count = count.toDouble())
    block.id = R.id.block_surface
    block.listener = this
    column.addView(block, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(this, 160)))
    column.addView(Ui.text(this, "Native text below the React block.", 14f))
    // The contracts: the app sets a value the block shows, and calls a member the block provides.
    val contractControls = LinearLayout(this)
    contractControls.orientation = LinearLayout.HORIZONTAL
    contractControls.addView(Ui.button(this, "Add a message") { AppServicesHost.messages.set(AppServicesHost.messages.value + 1) })
    contractControls.addView(Ui.button(this, "Ask the block") { askTheBlock() })
    column.addView(contractControls)
    answerLabel = Ui.text(this, "Block says: nothing yet", 14f)
    column.addView(answerLabel)
    setContentView(Ui.screen(this, column, "Embedded block") { finish() }.first)
    updateCountLabel()
  }

  /** A sync call to the contract `CounterReport`, which the block provides while it is on screen. */
  private fun askTheBlock() {
    answerLabel.text = try {
      "Block says: ${Contracts.consume(CounterReport).describe()}"
    } catch (error: ContractException) {
      "Block says nothing: ${error.reason}"
    }
  }

  private fun setCount(value: Int) {
    count = value
    updateCountLabel()
    block.updateProps(Counter.props(count = count.toDouble()))
  }

  private fun updateCountLabel() {
    countLabel.text = "  Stepper: $count  "
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    outState.putInt(KEY_COUNT, count)
  }

  override fun onSurfaceStateChanged(host: SurfaceHost, state: SurfaceState) {
    SurfaceLog.onSurfaceStateChanged(host, state)
    stateLabel.text = "Block: ${Ui.describe(state)}"
  }

  override fun onSurfaceTimings(host: SurfaceHost, timings: SurfaceTimings) = SurfaceLog.onSurfaceTimings(host, timings)

  companion object {
    private const val KEY_COUNT = "count"
  }
}
