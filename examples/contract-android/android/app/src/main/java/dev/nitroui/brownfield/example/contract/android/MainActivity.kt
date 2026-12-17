package dev.nitroui.brownfield.example.contract.android

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.fragment.app.Fragment
import nitroui.brownfield.contract.BackHandler
import nitroui.brownfield.contract.ContractException
import nitroui.brownfield.contract.ContractFailureReason
import nitroui.brownfield.contract.Contracts

/**
 * One Activity with a native back stack of Fragments. React screens are pushed on it like any other screen.
 * `adb shell am start -n <app>/.MainActivity --es scenario <id>` runs a scenario at launch (README, "Running the scenarios").
 */
class MainActivity : AppCompatActivity() {
  lateinit var runner: ScenarioRunner
    private set

  /** Set by the back button; read by the back-sync scenario. */
  var lastBack = "none"
    private set

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val content = FrameLayout(this).apply { id = R.id.main_content }
    setContentView(content)
    runner = ScenarioRunner(this)
    if (savedInstanceState == null) supportFragmentManager.beginTransaction().replace(R.id.main_content, HomeFragment(), "Home").commitNow()
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        pressBack()
      }
    })
    intent.getStringExtra("scenario")?.let { id -> mainHandler.postDelayed({ launchOnMain { runner.run(id) } }, 2000) }
  }

  /**
   * The back button. On the editor, React answers first (`BackHandler`), synchronously; the host closes the screen
   * only when nobody answers. Elsewhere it pops the native stack, or leaves the app from the home screen.
   */
  fun pressBack(): String {
    val top = supportFragmentManager.findFragmentById(R.id.main_content)
    if (top?.tag == "Editor") {
      try {
        if (Contracts.consume(BackHandler).handleBack()) {
          lastBack = "handled by React"
          return lastBack
        }
        lastBack = "React declined"
      } catch (error: ContractException) {
        lastBack = if (error.reason is ContractFailureReason.NoProvider) "nobody answers" else "failed: ${describe(error)}"
      }
    }
    if (supportFragmentManager.backStackEntryCount > 0) supportFragmentManager.popBackStackImmediate() else finish()
    return lastBack
  }

  fun push(fragment: Fragment, title: String) {
    supportFragmentManager.beginTransaction().replace(R.id.main_content, fragment, title).addToBackStack(title).commit()
    supportFragmentManager.executePendingTransactions()
  }

  fun topFragment(): Fragment? = supportFragmentManager.findFragmentById(R.id.main_content)
}

/** The native home screen: one button per scenario, and the log of results below. */
class HomeFragment : Fragment() {
  override fun onCreateView(inflater: LayoutInflater, parent: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    val activity = requireActivity() as MainActivity
    val column = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    val buttons = Ui.column(context)
    buttons.addView(Ui.text(context, "Contract demo", 22f))
    for (scenario in ScenarioRunner.ALL + Scenario("all", "Run every scenario") {}) {
      buttons.addView(Ui.button(context, scenario.title) { launchOnMain { activity.runner.run(scenario.id) } })
    }
    column.addView(ScrollView(context).apply { addView(buttons) }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1.2f))
    val log = TextView(context).apply {
      textSize = 11f
      typeface = android.graphics.Typeface.MONOSPACE
      setTextIsSelectable(true)
      text = DemoLog.lines.joinToString("\n")
    }
    val logScroll = ScrollView(context).apply { addView(log) }
    column.addView(logScroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
    DemoLog.onLine = { line ->
      log.append(if (log.text.isEmpty()) line else "\n$line")
      logScroll.post { logScroll.fullScroll(View.FOCUS_DOWN) }
    }
    return column
  }
}
