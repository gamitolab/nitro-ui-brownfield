package com.gamitolab.nuib.showcase

import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.LinearLayout
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import androidx.fragment.app.FragmentContainerView
import com.google.android.material.appbar.MaterialToolbar
import com.google.android.material.bottomnavigation.BottomNavigationView
import com.google.android.material.navigation.NavigationBarView

/** The shell: a top app bar, the current destination and the bottom navigation with the five destinations. */
class MainActivity : AppCompatActivity() {
  private lateinit var toolbar: MaterialToolbar
  private lateinit var bottom: BottomNavigationView
  /** True while a [CompactLandscapeScreen] is on top on a phone in landscape: no bottom navigation, a compact bar. */
  private var compact = false
  private var keyboardUp = false

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

    toolbar = MaterialToolbar(this)
    toolbar.setBackgroundColor(color(R.color.nuib_page))
    toolbar.setTitleTextColor(color(R.color.nuib_ink))
    toolbar.setNavigationOnClickListener { onBackPressedDispatcher.onBackPressed() }

    val content = FragmentContainerView(this)
    content.id = R.id.main_content

    bottom = BottomNavigationView(this)
    bottom.id = R.id.bottom_nav
    bottom.inflateMenu(R.menu.bottom_nav)
    // Five items: Material hides inactive labels by default above three; the design labels every destination.
    bottom.labelVisibilityMode = NavigationBarView.LABEL_VISIBILITY_LABELED
    bottom.setBackgroundColor(color(R.color.nuib_paper))
    bottom.setOnItemSelectedListener { item ->
      Destination.forMenu(item.itemId)?.let { show(it) }
      true
    }

    val root = LinearLayout(this)
    root.orientation = LinearLayout.VERTICAL
    root.setBackgroundColor(color(R.color.nuib_page))
    root.addView(toolbar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    root.addView(content, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
    root.addView(bottom, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    setContentView(root)
    // One owner for the keyboard: while it is up, the bottom navigation hides and the content ends at the
    // keyboard's top edge, so a screen's bottom bar sits on the keyboard. The window is edge to edge (target SDK 36),
    // so the IME arrives as an inset rather than as a resized window.
    ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
      val up = insets.isVisible(WindowInsetsCompat.Type.ime())
      keyboardUp = up
      bottom.visibility = if (up || compact) View.GONE else View.VISIBLE
      // In landscape the navigation bar and a display cutout sit at the sides: keep every screen clear of them.
      val sides = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      view.updatePadding(left = sides.left, right = sides.right, bottom = if (up) ime else 0)
      insets
    }

    // Edge to edge: the top app bar takes the status bar inset; the bottom navigation pads itself for the gesture bar.
    ViewCompat.setOnApplyWindowInsetsListener(toolbar) { view, insets ->
      view.updatePadding(top = insets.getInsets(WindowInsetsCompat.Type.systemBars()).top)
      insets
    }

    if (savedInstanceState == null) {
      bottom.selectedItemId = Destination.HOME.menuId
    } else {
      refreshBar()
    }
  }

  /** The bar names the top screen of the visible destination and shows a back arrow when it can go back. */
  fun refreshBar() {
    // During a tab switch a new stack can be in the list before it is attached; it refreshes the bar once it is.
    val stack = supportFragmentManager.fragments.filterIsInstance<StackFragment>().firstOrNull { !it.isHidden && it.isAdded && it.host != null } ?: return
    toolbar.title = stack.title
    applyOrientation(stack.top)
    if (stack.canGoBack) {
      toolbar.setNavigationIcon(R.drawable.ic_back)
      toolbar.navigationContentDescription = "Back"
    } else {
      toolbar.navigationIcon = null
    }
    // The top screen's action, if it has one, at the end of the bar.
    toolbar.menu.clear()
    val action = (stack.top as? BarActionScreen)?.barAction(toolbar.context) ?: return
    (action.parent as? ViewGroup)?.removeView(action)
    toolbar.menu.add(action.contentDescription ?: "").apply {
      setShowAsAction(android.view.MenuItem.SHOW_AS_ACTION_ALWAYS)
      actionView = action
    }
  }

  /**
   * Portrait for every screen but a [RotatableScreen]; on a phone in landscape a [CompactLandscapeScreen] gets the
   * whole height: the bottom navigation hides and the top app bar turns compact. Portrait restores both.
   */
  private fun applyOrientation(top: androidx.fragment.app.Fragment?) {
    val wanted = if (top is RotatableScreen) ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED else ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
    if (requestedOrientation != wanted) requestedOrientation = wanted
    val configuration = resources.configuration
    compact = top is CompactLandscapeScreen && configuration.orientation == Configuration.ORIENTATION_LANDSCAPE &&
      configuration.screenWidthDp < com.gamitolab.nuib.showcase.charts.ChartsWideFragment.WIDE_DP
    bottom.visibility = if (compact || keyboardUp) View.GONE else View.VISIBLE
    toolbar.minimumHeight = dp(if (compact) 44f else 56f)
    toolbar.setTitleTextAppearance(this, if (compact) com.google.android.material.R.style.TextAppearance_Material3_TitleSmall
      else com.google.android.material.R.style.TextAppearance_Material3_TitleLarge)
    toolbar.setTitleTextColor(color(R.color.nuib_ink))
  }

  /** Switches to `destination`, as its bottom bar item does. */
  fun select(destination: Destination) {
    bottom.selectedItemId = destination.menuId
  }

  private fun show(destination: Destination) {
    toolbar.title = destination.title
    val manager = supportFragmentManager
    if (manager.findFragmentByTag(destination.tag)?.isVisible == true) return
    // One fragment per destination, kept alive while hidden, so a live surface stays live across tab switches.
    val transaction = manager.beginTransaction().setReorderingAllowed(true)
    manager.fragments.forEach { transaction.hide(it) }
    val existing = manager.findFragmentByTag(destination.tag)
    if (existing == null) {
      transaction.add(R.id.main_content, destination.makeFragment(), destination.tag)
    } else {
      transaction.show(existing)
    }
    transaction.commitNow()
    refreshBar()
  }
}
