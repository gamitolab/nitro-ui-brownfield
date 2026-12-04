package com.gamitolab.nuib.showcase

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.core.os.bundleOf
import androidx.fragment.app.Fragment

/** A screen pushed on a destination's stack names itself for the top app bar. */
interface TitledScreen {
  val screenTitle: String
}

/**
 * A screen with one action in the top app bar (Home's "X-ray", Compare's "Solo run"). The top app bar belongs to the
 * Activity, so the screen hands it a view; the screen keeps that view and its state.
 */
interface BarActionScreen {
  fun barAction(context: android.content.Context): View
}

/**
 * A screen that may turn to landscape. Every other screen is held in portrait: the shell asks for portrait whenever
 * such a screen is on top (landscape only on the Compare root, the Charts root and the charts
 * video screen).
 */
interface RotatableScreen

/**
 * A rotatable screen that wants the whole height on a phone in landscape: the shell hides the bottom navigation and
 * uses a compact top app bar while it is on top. Not applied from [ChartsWideFragment.WIDE_DP] dp up.
 */
interface CompactLandscapeScreen : RotatableScreen

/**
 * One destination's stack of screens. Screens are added on top and the one below is hidden, not destroyed, so its
 * views (and any surface host in them) stay as they were, like a navigation controller on iOS.
 *
 * Back pops the stack. The callback is registered when the destination is created, so callbacks registered later
 * (for example by a navigation stack inside a surface) come first: back reaches a surface's inner step before it
 * pops the native screen.
 */
class StackFragment : Fragment() {
  private val back = object : OnBackPressedCallback(false) {
    override fun handleOnBackPressed() {
      childFragmentManager.popBackStack()
    }
  }

  val destination: Destination
    get() = Destination.valueOf(requireArguments().getString(ARG_DESTINATION)!!)

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View =
    FrameLayout(requireContext()).apply { id = R.id.stack_content }

  override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
    super.onViewCreated(view, savedInstanceState)
    if (savedInstanceState == null) {
      childFragmentManager.beginTransaction().setReorderingAllowed(true)
        .add(R.id.stack_content, destination.makeRoot()).commitNow()
    }
    requireActivity().onBackPressedDispatcher.addCallback(viewLifecycleOwner, back)
    childFragmentManager.addOnBackStackChangedListener { changed() }
    changed()
  }

  override fun onHiddenChanged(hidden: Boolean) {
    super.onHiddenChanged(hidden)
    changed()
  }

  /** Puts `screen` on top of this destination's stack. */
  fun push(screen: Fragment) {
    val manager = childFragmentManager
    val transaction = manager.beginTransaction().setReorderingAllowed(true)
    manager.fragments.filter { !it.isHidden }.forEach { transaction.hide(it) }
    transaction.add(R.id.stack_content, screen).addToBackStack(null).commit()
  }

  /** Removes the top screen. */
  fun pop() {
    childFragmentManager.popBackStack()
  }

  val canGoBack: Boolean
    get() = childFragmentManager.backStackEntryCount > 0

  /** The screen on top of this stack. */
  val top: Fragment?
    get() = childFragmentManager.fragments.lastOrNull { !it.isHidden }

  val title: String
    get() = (top as? TitledScreen)?.screenTitle ?: destination.title

  private fun changed() {
    // onHiddenChanged can run before this fragment is attached (a destination added hidden in a tab switch).
    if (host == null) return
    back.isEnabled = !isHidden && canGoBack
    (activity as? MainActivity)?.refreshBar()
  }

  companion object {
    private const val ARG_DESTINATION = "destination"

    fun newInstance(destination: Destination) = StackFragment().apply { arguments = bundleOf(ARG_DESTINATION to destination.name) }
  }
}

/** The stack the given screen was pushed on. */
val Fragment.stack: StackFragment?
  get() {
    var current: Fragment? = parentFragment
    while (current != null) {
      if (current is StackFragment) return current
      current = current.parentFragment
    }
    return null
  }
