package dev.nitroui.brownfield.viewer

import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.appcompat.app.AppCompatActivity
import nitroui.brownfield.SurfaceFragment

/** Full screen: a `SurfaceFragment`, the library's full-screen host, filling its own Activity, with a Close button. */
class ScreenActivity : AppCompatActivity() {
  private var fragment: SurfaceFragment? = null
  private var session: SurfaceSession? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    supportActionBar?.hide()
    val name = requireNotNull(intent.getStringExtra(SurfaceActivity.EXTRA_NAME))
    val session = SurfaceSessions.get(name)
    this.session = session
    val root = FrameLayout(this)
    val container = FrameLayout(this).apply { id = CONTAINER_ID; tag = "viewer.screen" }
    root.addView(container, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    root.addView(
      Ui.button(this, "Close", "viewer.screen.close") { finish() },
      FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END).apply {
        val margin = Ui.dp(this@ScreenActivity, 24)
        setMargins(margin, margin * 2, margin, margin)
      },
    )
    Ui.setContent(this, root)
    // The detail screen is gone (process death): nothing to show.
    if (session == null) {
      finish()
      return
    }
    val existing = supportFragmentManager.findFragmentById(CONTAINER_ID) as? SurfaceFragment
    val host = existing ?: session.makeDescriptor()?.let { SurfaceFragment.newInstance(it) }
    if (host == null) {
      finish()
      return
    }
    host.listener = session.listener(TestFrame.SCREEN.tag)
    if (existing == null) supportFragmentManager.beginTransaction().add(CONTAINER_ID, host).commitNow()
    session.register(host, TestFrame.SCREEN.tag)
    fragment = host
  }

  override fun onDestroy() {
    if (isFinishing) fragment?.let { host -> session?.unregister(host) ?: host.close() }
    super.onDestroy()
  }

  companion object {
    private val CONTAINER_ID = android.view.View.generateViewId()
  }
}
