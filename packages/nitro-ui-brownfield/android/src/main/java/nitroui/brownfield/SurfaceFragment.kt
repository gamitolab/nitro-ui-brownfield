package nitroui.brownfield

import android.content.Context
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.annotation.RestrictTo
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentActivity
import androidx.fragment.app.FragmentFactory
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.ViewModelProvider
import com.margelo.nitro.renderer.HybridViewController

/**
 * A full-screen or partial surface hosted by the app's own `FragmentManager`.
 *
 * The React tree outlives this fragment's view: the renderer controller lives in a fragment-scoped
 * `ViewModel`, so a fragment sitting on the back stack, or re-created by a configuration change,
 * shows the same tree again. After process death the system re-creates the fragment from its
 * arguments, which always hold the latest descriptor, and the surface mounts again.
 *
 * The controller's own `NitroFragment` is a child of this fragment, so React content that needs a
 * fragment (for example `nitro-ui-navigation` stacks) works inside a surface.
 *
 * Commands issued from a listener callback run on the next main-looper turn ([SurfaceHostListener]).
 * One descriptor id is open in one host at a time: a second host fails with
 * [SurfaceFailureReason.DuplicateSurfaceId].
 * [close] is final: a closed fragment never opens again.
 * All members are main-thread only.
 *
 * Its [SurfaceActivity] ([BrownfieldRuntime.activity]) is active while the fragment is resumed and not hidden. A
 * subclass that overrides [onHiddenChanged] must call `super`, or hiding and showing it no longer changes its activity.
 */
open class SurfaceFragment : Fragment(), SurfaceHost {
  /** Not restored after re-creation; see [resolveListener] for the lookup order. */
  var listener: SurfaceHostListener? = null

  private var session: SurfaceSession? = null
  private var pendingFallbackFactory: ((Context, SurfaceFailure) -> View)? = null
  private var containerId = View.NO_ID
  private var announced = false
  /** [close] was called: this host never opens again. */
  private var closed = false
  private val activityObserver = LifecycleEventObserver { _, event ->
    if (event == Lifecycle.Event.ON_RESUME || event == Lifecycle.Event.ON_PAUSE) updateActivity()
  }

  override val descriptor: SurfaceDescriptor
    get() = session?.descriptor ?: SurfaceDescriptor.fromBundle(requireArguments())

  override val state: SurfaceState
    get() = session?.state ?: if (closed) SurfaceState.Closed else SurfaceState.Described

  override var fallbackViewFactory: ((Context, SurfaceFailure) -> View)?
    get() = session?.fallbackViewFactory ?: pendingFallbackFactory
    set(value) {
      BrownfieldRuntime.checkMainThread()
      pendingFallbackFactory = value
      session?.fallbackViewFactory = value
    }

  override fun onCreate(savedInstanceState: Bundle?) {
    // Renderer fragments cannot be re-created from saved state (NitroFragment throws).
    // Restore them as placeholders and drop those: the session embeds its controller again.
    childFragmentManager.fragmentFactory = RendererFragmentFilter
    super.onCreate(savedInstanceState)
    val placeholders = childFragmentManager.fragments.filterIsInstance<RestoredRendererFragment>()
    if (placeholders.isNotEmpty()) {
      val transaction = childFragmentManager.beginTransaction()
      for (placeholder in placeholders) transaction.remove(placeholder)
      transaction.commitNowAllowingStateLoss()
    }
    containerId = savedInstanceState?.getInt(KEY_CONTAINER_ID, View.NO_ID)?.takeIf { it != View.NO_ID } ?: View.generateViewId()
    val store = ViewModelProvider(this)[SurfaceSessionStore::class.java]
    val session = store.session(SurfaceDescriptor.fromBundle(requireArguments()), this)
    session.owner = this
    session.listener = ::resolveListener
    pendingFallbackFactory?.let { session.fallbackViewFactory = it }
    this.session = session
    lifecycle.addObserver(activityObserver)
    if (closed) session.close()
    // Only a session this instance took over already opened (configuration change) needs an
    // announcement; a new one reports its own transitions, so announcing it in onStart repeated
    // `mounting`.
    announced = session.state == SurfaceState.Described
  }

  override fun onStart() {
    super.onStart()
    // A re-created fragment (configuration change) learns the state of the session it took over.
    if (!announced) {
      announced = true
      session?.announceStateToNewOwner()
    }
  }

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val view = FrameLayout(requireContext())
    view.id = containerId
    return view
  }

  override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
    super.onViewCreated(view, savedInstanceState)
    val session = checkNotNull(session)
    session.owner = this
    // Placing the host opens it; created from a listener callback, that happens on the next turn.
    Commands.run {
      if (this.view !== view || closed) return@run
      session.attachContainer(FragmentContainer(view as ViewGroup))
      session.openNow()
    }
  }

  override fun onHiddenChanged(hidden: Boolean) {
    super.onHiddenChanged(hidden)
    updateActivity()
  }

  /** Reports this host's current facts to its session; only the host that currently shows the session speaks. */
  private fun updateActivity() {
    val session = session ?: return
    if (session.owner !== this) return
    val isActive = !closed && !isHidden && lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
    session.updateActivity(isActive, activityWide = !isActive && activityIsPausing(activity))
  }

  override fun onDestroyView() {
    session?.detachContainer()
    super.onDestroyView()
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    outState.putInt(KEY_CONTAINER_ID, containerId)
  }

  override fun onDestroy() {
    super.onDestroy()
    val session = session ?: return
    if (session.owner === this) session.owner = null
    // The Activity is being re-created: the system builds a new fragment, which takes the session over with its
    // React tree. This instance is done and its state is `closed` from now on. The listener is not told: see
    // SurfaceHostView.leaveForRecreation.
    if (activity?.isChangingConfigurations == true && !closed && session.state != SurfaceState.Closed) {
      closed = true
      this.session = null
    }
  }

  override fun updateProps(props: Map<String, Any?>) {
    BrownfieldRuntime.checkMainThread()
    val session = session
    if (session == null) {
      // Not created yet: validate and keep the new props in the arguments.
      val updated = SurfaceDescriptor.fromBundle(requireArguments()).withProps(props)
      requireArguments().putString(SurfaceDescriptor.KEY_DESCRIPTOR, updated.toJson())
      return
    }
    session.updateProps(props) {
      // Mutate the arguments in place (setArguments throws once state is saved): restoration after
      // process death uses the latest props.
      requireArguments().putString(SurfaceDescriptor.KEY_DESCRIPTOR, session.descriptor.toJson())
    }
  }

  override fun retry() {
    BrownfieldRuntime.checkMainThread()
    session?.retry()
  }

  override fun close() {
    BrownfieldRuntime.checkMainThread()
    closed = true
    session?.close()
  }

  /** `listener` → parent fragment → Activity → [BrownfieldRuntime.defaultSurfaceListener]. */
  private fun resolveListener(): SurfaceHostListener? =
    listener ?: parentFragment as? SurfaceHostListener ?: activity as? SurfaceHostListener ?: BrownfieldRuntime.defaultSurfaceListener

  private inner class FragmentContainer(override val view: ViewGroup) : SurfaceContainer {
    override val activity: FragmentActivity?
      get() = this@SurfaceFragment.activity

    override fun embed(controller: HybridViewController) {
      val fragment = controller.fragment
      if (fragment.isAdded) return
      val manager = childFragmentManager
      val transaction = manager.beginTransaction().add(view.id, fragment)
      if (manager.isStateSaved) transaction.commitNowAllowingStateLoss() else transaction.commitNow()
    }

    override fun remove(controller: HybridViewController) {
      val fragment = controller.fragment
      val manager = childFragmentManager
      if (!fragment.isAdded || fragment.parentFragmentManager !== manager || manager.isDestroyed) return
      val transaction = manager.beginTransaction().remove(fragment)
      if (manager.isStateSaved) transaction.commitNowAllowingStateLoss() else transaction.commitNow()
    }
  }

  companion object {
    private const val KEY_CONTAINER_ID = "nitroui.brownfield.container"

    /** The descriptor goes into the fragment's arguments. */
    @JvmStatic
    fun newInstance(descriptor: SurfaceDescriptor): SurfaceFragment = SurfaceFragment().also { it.arguments = descriptor.toBundle() }
  }
}

/**
 * Stands in for a renderer fragment restored from saved state; removed right away. Not API: the
 * fragment manager instantiates it by name, which works because Kotlin `internal` is public in bytecode.
 */
@RestrictTo(RestrictTo.Scope.LIBRARY)
internal class RestoredRendererFragment : Fragment()

/** Instantiates renderer fragments (package `com.margelo.nitro`) as [RestoredRendererFragment]. */
private object RendererFragmentFilter : FragmentFactory() {
  override fun instantiate(classLoader: ClassLoader, className: String): Fragment =
    if (className.startsWith("com.margelo.nitro.")) RestoredRendererFragment() else super.instantiate(classLoader, className)
}
