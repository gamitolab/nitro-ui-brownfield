package com.example.hostandroid

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentContainerView
import androidx.fragment.app.FragmentManager
import com.gamitolab.hostui.Profile
import nitroui.brownfield.SurfaceHost
import nitroui.brownfield.SurfaceHostListener
import nitroui.brownfield.SurfaceState
import nitroui.brownfield.SurfaceTimings

/**
 * The app's own launcher Activity: a native menu and a native back stack of Fragments. The React
 * surface `Profile` is pushed on that stack like any other screen.
 */
class MainActivity : AppCompatActivity(), SurfaceHostListener {
  private lateinit var header: Ui.Header

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val content = FragmentContainerView(this)
    content.id = R.id.main_content
    val (screen, header) = Ui.screen(this, content) { onBackPressedDispatcher.onBackPressed() }
    this.header = header
    setContentView(screen)
    if (savedInstanceState == null) {
      supportFragmentManager.beginTransaction().replace(R.id.main_content, MenuFragment()).commit()
    }
    supportFragmentManager.addOnBackStackChangedListener(
      object : FragmentManager.OnBackStackChangedListener {
        override fun onBackStackChanged() = updateTitle()

        override fun onBackStackChangeCommitted(fragment: Fragment, pop: Boolean) = updateTitle()
      }
    )
    updateTitle()
  }

  /**
   * The header follows the screen shown, not the back-stack count: during a predictive back,
   * `backStackEntryCount` still includes the entry being popped.
   */
  private fun updateTitle() {
    val screen = supportFragmentManager.findFragmentById(R.id.main_content)
    val title = screen?.takeUnless { it is MenuFragment }?.tag
    header.back.visibility = if (title != null) View.VISIBLE else View.GONE
    header.title.text = title ?: getString(R.string.app_name)
  }

  /** Pushes [fragment] on the native back stack; [title] is its header and its tag. */
  fun push(fragment: Fragment, title: String) {
    supportFragmentManager.beginTransaction().replace(R.id.main_content, fragment, title).addToBackStack(title).commit()
  }

  // Surfaces pushed here (and re-created after process death) report to the Activity.
  override fun onSurfaceStateChanged(host: SurfaceHost, state: SurfaceState) = SurfaceLog.onSurfaceStateChanged(host, state)

  override fun onSurfaceTimings(host: SurfaceHost, timings: SurfaceTimings) = SurfaceLog.onSurfaceTimings(host, timings)
}

/** The native home screen. */
class MenuFragment : Fragment() {
  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    val column = Ui.column(context)
    column.addView(Ui.text(context, "Native menu", 22f))
    column.addView(Ui.text(context, "Every screen here is native; Nitro UI appears only where a screen asks for a surface.", 14f))
    column.addView(
      Ui.button(context, "Full-screen React surface") {
        (activity as MainActivity).push(Profile.fragment(userName = "Ada"), "Profile (React)")
      }
    )
    column.addView(Ui.button(context, "Embedded React block") { startActivity(Intent(context, EmbeddedBlockActivity::class.java)) })
    return ScrollView(context).apply { addView(column) }
  }
}

/** Small view builders, so the screens stay readable without layouts. */
object Ui {
  fun column(context: Context): LinearLayout {
    val column = LinearLayout(context)
    column.orientation = LinearLayout.VERTICAL
    val padding = dp(context, 16)
    column.setPadding(padding, padding, padding, padding)
    column.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    return column
  }

  fun text(context: Context, value: String, size: Float): TextView {
    val view = TextView(context)
    view.text = value
    view.textSize = size
    view.setTextColor(Color.BLACK)
    view.setPadding(0, dp(context, 4), 0, dp(context, 4))
    return view
  }

  fun button(context: Context, title: String, onClick: (Button) -> Unit): Button {
    val button = Button(context)
    button.text = title
    button.isAllCaps = false
    button.gravity = Gravity.CENTER
    button.setOnClickListener { onClick(button) }
    return button
  }

  /** `live`, `failed: bundle-missing`, … as shown in the screens' state labels. */
  fun describe(state: SurfaceState): String =
    when (state) {
      is SurfaceState.Failed -> "failed: ${state.failure.cause.serialized}"
      else -> state.toString().lowercase()
    }

  class Header(val title: TextView, val back: Button)

  /**
   * A native screen: a header with a back button and a title, then [body]. Padded by the system
   * bars, because apps targeting SDK 35+ draw edge to edge.
   */
  fun screen(activity: AppCompatActivity, body: View, title: String = "", onBack: () -> Unit): Pair<View, Header> {
    val root = LinearLayout(activity)
    root.orientation = LinearLayout.VERTICAL
    root.setBackgroundColor(Color.parseColor("#fafafa"))
    val bar = LinearLayout(activity)
    bar.orientation = LinearLayout.HORIZONTAL
    bar.gravity = Gravity.CENTER_VERTICAL
    bar.setBackgroundColor(Color.parseColor("#1f2937"))
    val back = button(activity, "‹ Back") { onBack() }
    val heading = text(activity, title, 20f)
    heading.setTextColor(Color.WHITE)
    heading.setPadding(dp(activity, 16), dp(activity, 12), dp(activity, 16), dp(activity, 12))
    bar.addView(back)
    bar.addView(heading)
    root.addView(bar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    root.addView(body, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
    ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      insets
    }
    return root to Header(heading, back)
  }

  fun dp(context: Context, value: Int): Int = (value * context.resources.displayMetrics.density).toInt()
}
