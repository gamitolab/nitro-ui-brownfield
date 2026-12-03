package nitroui.brownfield.development

import android.app.Activity
import android.app.Application
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.annotation.RestrictTo
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.margelo.nitro.dev.DevMenu
import java.lang.ref.WeakReference
import nitroui.brownfield.BrownfieldLog

/**
 * The development build's visible state, drawn over whichever Activity of the app is in front: a green indicator
 * ("React dev · connected to host:port") that opens the developer menu, or an orange notice with the cause when the
 * dev server did not answer, with Retry and Dismiss. Each is one view added to the Activity's decor view, so the
 * app's own views, focus and back handling are untouched.
 *
 * Content descriptions (UiAutomator, TalkBack): `nuib.dev.indicator`, `nuib.dev.notice`, `nuib.dev.retry`,
 * `nuib.dev.dismiss`.
 */
@RestrictTo(RestrictTo.Scope.LIBRARY)
internal object DevelopmentOverlay : Application.ActivityLifecycleCallbacks {
  const val INDICATOR = "nuib.dev.indicator"
  const val NOTICE = "nuib.dev.notice"
  const val RETRY = "nuib.dev.retry"
  const val DISMISS = "nuib.dev.dismiss"

  private sealed interface Content {
    data class Connecting(val server: String) : Content

    data class Connected(val server: String) : Content

    data class Unreachable(val server: String, val cause: String) : Content
  }

  private var content: Content? = null
  private var installed = false
  private var front: WeakReference<Activity>? = null
  private var shown: WeakReference<View>? = null

  fun install(application: Application) {
    if (installed) return
    installed = true
    application.registerActivityLifecycleCallbacks(this)
  }

  fun clear() = set(null)

  fun showConnecting(server: String) = set(Content.Connecting(server))

  fun showIndicator(server: String) = set(Content.Connected(server))

  fun showNotice(server: String, cause: String) = set(Content.Unreachable(server, cause))

  fun hideNotice() {
    if (content is Content.Unreachable) set(null)
  }

  /** The notice's text: the server, the cause, and what shows instead. */
  fun noticeText(server: String, cause: String) =
    // Platform messages often end in a full stop ("Could not connect to the server."): not twice.
    "The dev server $server did not answer: ${cause.trimEnd().trimEnd('.')}. Showing the app's embedded content."

  fun indicatorText(server: String) = "React dev · connected to $server"

  private fun set(next: Content?) {
    content = next
    render()
  }

  private fun render() {
    shown?.get()?.let { (it.parent as? ViewGroup)?.removeView(it) }
    shown = null
    val activity = front?.get() ?: return
    if (activity.isFinishing || activity.isDestroyed) return
    val view = build(activity, content ?: return)
    val decor = activity.window.decorView as? FrameLayout ?: return
    val params = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.START)
    val margin = dp(activity, 12)
    params.setMargins(margin, margin, margin, margin)
    // Keep clear of the navigation bar and the keyboard.
    ViewCompat.setOnApplyWindowInsetsListener(view) { target, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
      (target.layoutParams as? FrameLayout.LayoutParams)?.let {
        it.bottomMargin = margin + bars.bottom
        it.leftMargin = margin + bars.left
        target.layoutParams = it
      }
      insets
    }
    decor.addView(view, params)
    ViewCompat.requestApplyInsets(view)
    shown = WeakReference(view)
  }

  private fun build(activity: Activity, content: Content): View =
    when (content) {
      is Content.Connecting -> pill(activity, "React dev · connecting to ${content.server}", Color.rgb(0x47, 0x55, 0x69)).apply {
        contentDescription = INDICATOR
      }
      is Content.Connected -> pill(activity, indicatorText(content.server), Color.rgb(0x04, 0x78, 0x57)).apply {
        contentDescription = INDICATOR
        setOnClickListener { openDeveloperMenu(activity) }
      }
      is Content.Unreachable -> notice(activity, noticeText(content.server, content.cause))
    }

  private fun openDeveloperMenu(activity: Activity) {
    try {
      DevMenu.toggle()
    } catch (error: IllegalStateException) {
      // NitroUIDev shows its menu over the Activity of an attached Nitro UI host.
      BrownfieldLog.w("[brownfield] dev: the developer menu needs a React surface on screen (${error.message})")
      Toast.makeText(activity, "Open a React surface to use the developer menu", Toast.LENGTH_SHORT).show()
    }
  }

  private fun pill(activity: Activity, text: String, color: Int): TextView =
    TextView(activity).apply {
      this.text = text
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      val horizontal = dp(activity, 12)
      val vertical = dp(activity, 6)
      setPadding(horizontal, vertical, horizontal, vertical)
      background = GradientDrawable().apply {
        cornerRadius = dp(activity, 16).toFloat()
        setColor(color)
      }
      elevation = dp(activity, 6).toFloat()
    }

  private fun notice(activity: Activity, text: String): View =
    LinearLayout(activity).apply {
      orientation = LinearLayout.VERTICAL
      contentDescription = NOTICE
      val padding = dp(activity, 12)
      setPadding(padding, padding, padding, padding)
      background = GradientDrawable().apply {
        cornerRadius = dp(activity, 12).toFloat()
        setColor(Color.rgb(0xC2, 0x41, 0x0C))
      }
      elevation = dp(activity, 6).toFloat()
      minimumWidth = dp(activity, 240)
      addView(
        TextView(activity).apply {
          this.text = text
          setTextColor(Color.WHITE)
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
          maxWidth = dp(activity, 320)
        }
      )
      val buttons = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.END }
      buttons.addView(button(activity, "Retry", RETRY) { DevelopmentLoader.retry() })
      buttons.addView(button(activity, "Dismiss", DISMISS) { DevelopmentLoader.dismiss() })
      addView(buttons, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }

  private fun button(activity: Activity, title: String, description: String, action: () -> Unit): Button =
    Button(activity, null, android.R.attr.borderlessButtonStyle).apply {
      text = title
      contentDescription = description
      setTextColor(Color.WHITE)
      setOnClickListener { action() }
    }

  private fun dp(activity: Activity, value: Int): Int = (value * activity.resources.displayMetrics.density).toInt()

  // Follows the Activity in front.

  override fun onActivityResumed(activity: Activity) {
    front = WeakReference(activity)
    render()
  }

  override fun onActivityPaused(activity: Activity) {
    if (front?.get() === activity) {
      shown?.get()?.let { (it.parent as? ViewGroup)?.removeView(it) }
      shown = null
    }
  }

  override fun onActivityDestroyed(activity: Activity) {
    if (front?.get() === activity) front = null
  }

  override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}

  override fun onActivityStarted(activity: Activity) {}

  override fun onActivityStopped(activity: Activity) {}

  override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
}
