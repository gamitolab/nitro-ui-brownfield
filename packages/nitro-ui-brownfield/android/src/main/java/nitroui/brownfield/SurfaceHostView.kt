package nitroui.brownfield

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.os.Handler
import android.os.Looper
import android.os.Parcel
import android.os.Parcelable
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.findViewTreeLifecycleOwner
import androidx.lifecycle.findViewTreeViewModelStoreOwner
import com.margelo.nitro.renderer.HybridViewController

/**
 * An embedded block inside a native screen. It needs a view id to survive
 * process death, like any Android view with saved state.
 *
 * Its Activity is found through its context. It can be any Activity: a `FragmentActivity` (for example
 * `AppCompatActivity`) or a plain `android.app.Activity`. In a plain Activity it renders and reports its
 * [SurfaceActivity], but it has no session store (see below), and the Nitro UI APIs that reach the host's Activity
 * (the screen, the window, presenting a screen, back handling) need a `FragmentActivity`. A [SurfaceFragment] always
 * needs a `FragmentActivity`, as every fragment does.
 *
 * Its session lives in the `ViewModel` of the nearest `ViewModelStoreOwner` (usually the
 * Activity), keyed by descriptor id, so it survives configuration change. It saves its descriptor
 * and, when restored, takes the saved one (same id, latest props) before it opens. It opens one
 * main-looper message after it is attached to a window; detaching alone does not close it.
 *
 * Lifecycle:
 * - [close] is final: a view closed before its first attach never opens.
 * - A view dropped without [close] is closed when its view-tree `LifecycleOwner` (the Activity, or
 *   a Fragment's view) is destroyed, unless the Activity is changing configuration or the view was
 *   attached again by the next main-looper turn.
 * - A view with no `ViewModelStoreOwner` above it (inside a framework `Dialog` or a plain Activity) has no
 *   session store, so its session cannot outlive the view: it is closed when the view is detached
 *   and not attached again by the next main-looper turn. A re-creation of a plain Activity therefore closes the
 *   surface (its listener hears `closed`), and the new view opens a new session, even with the same descriptor.
 * - Keep the descriptor when you re-create the view (a field or saved state of the screen that
 *   builds it) and the new view takes over the same session: same id, latest props, same React
 *   tree on a configuration change. A view built with a new descriptor each time is a new surface.
 * - One descriptor id is open in one host at a time: a second host fails with
 *   [SurfaceFailureReason.DuplicateSurfaceId].
 *
 * Its [SurfaceActivity] ([BrownfieldRuntime.activity]) is active while it is attached, visible (with all its
 * ancestors) and its view-tree `LifecycleOwner` is resumed; without one (a framework `Dialog`), while its Activity is
 * resumed. A plain Activity has no `Lifecycle`: its resumes and pauses come from `Application.ActivityLifecycleCallbacks`,
 * which [BrownfieldRuntime.configure] registers, so an Activity resumed before `configure` counts as resumed until its
 * next pause. The rules are the same in every Activity: a pause of the whole Activity keeps the activation order.
 * Scrolling out of view does not change it. Inside a fragment that goes to the back stack, the view is closed
 * with the fragment's view, so its id leaves the registry ([BrownfieldRuntime.activity] returns null): a block that must
 * survive a back-stack push must be a [SurfaceFragment].
 *
 * All members are main-thread only.
 */
@SuppressLint("ViewConstructor") // A host view always starts with a descriptor; no XML inflation.
class SurfaceHostView(context: Context, descriptor: SurfaceDescriptor) : FrameLayout(context), SurfaceHost {
  var listener: SurfaceHostListener? = null

  private var current: SurfaceDescriptor = descriptor
  private var session: SurfaceSession? = null
  private var pendingFallbackFactory: ((Context, SurfaceFailure) -> View)? = null
  private val container = ViewContainer()
  /** [close] was called: this host never opens again. */
  private var closed = false
  private var observedLifecycle: Lifecycle? = null
  private val lifecycleObserver =
    LifecycleEventObserver { _, event ->
      when (event) {
        Lifecycle.Event.ON_RESUME, Lifecycle.Event.ON_PAUSE -> updateActivity()
        Lifecycle.Event.ON_DESTROY -> lifecycleOwnerDestroyed()
        else -> Unit
      }
    }
  /**
   * Without a view-tree `LifecycleOwner` (a framework `Dialog`), the Activity's lifecycle decides whether this host is
   * resumed. This observer only reports activity; it never closes the host.
   */
  private var observedActivityLifecycle: Lifecycle? = null
  private val activityLifecycleObserver =
    LifecycleEventObserver { _, event ->
      if (event == Lifecycle.Event.ON_RESUME || event == Lifecycle.Event.ON_PAUSE) updateActivity()
    }
  /**
   * Without a view-tree `LifecycleOwner` and without a `FragmentActivity` (a plain `android.app.Activity`), the
   * Activity's resumes and pauses come from [PlainActivities]. Like the observer above, this only reports activity.
   */
  private var observedPlainActivity: Activity? = null
  private var stopObservingPlainActivity: (() -> Unit)? = null
  /** Last value of [onVisibilityAggregated]: this view and all its ancestors are visible. */
  private var aggregatedVisible = false

  override val descriptor: SurfaceDescriptor
    get() = session?.descriptor ?: current

  override val state: SurfaceState
    get() = session?.state ?: if (closed) SurfaceState.Closed else SurfaceState.Described

  override var fallbackViewFactory: ((Context, SurfaceFailure) -> View)?
    get() = session?.fallbackViewFactory ?: pendingFallbackFactory
    set(value) {
      BrownfieldRuntime.checkMainThread()
      pendingFallbackFactory = value
      session?.fallbackViewFactory = value
    }

  // Opens one main-thread message after attaching. A relaunched Activity keeps its window, so this
  // view can be attached inside onCreate, before onRestoreInstanceState hands it the saved
  // descriptor; opening right away would mount the fresh descriptor instead.
  private val openAfterRestore = Runnable {
    Commands.run {
      if (!isAttachedToWindow || closed) return@run
      val session = session ?: obtainSession()
      session.attachContainer(container)
      // The session may not have existed when the owner replayed ON_RESUME: report the current facts now.
      updateActivity()
      session.openNow()
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (closed) return
    observeLifecycleOwner()
    post(openAfterRestore)
  }

  override fun onDetachedFromWindow() {
    removeCallbacks(openAfterRestore)
    updateActivity(attached = false)
    session?.detachContainer()
    // Without a session store nothing can take the session over: detached for good means closed.
    if (session != null && session?.store == null) closeUnlessAttachedNextTurn()
    super.onDetachedFromWindow()
  }

  override fun onVisibilityAggregated(isVisible: Boolean) {
    super.onVisibilityAggregated(isVisible)
    aggregatedVisible = isVisible
    updateActivity()
  }

  /**
   * Reports this host's current facts to its session: active while attached, visible and its lifecycle owner (or, without
   * one, its Activity) is resumed. Only the host that currently shows the session speaks.
   */
  private fun updateActivity(attached: Boolean = isAttachedToWindow) {
    val session = session ?: return
    if (session.owner !== this) return
    val plainActivity = observedPlainActivity
    if (plainActivity != null) {
      val isActive = !closed && attached && aggregatedVisible && PlainActivities.isResumed(plainActivity)
      session.updateActivity(isActive, activityWide = !isActive && PlainActivities.isPausing(plainActivity))
      return
    }
    val activity = findActivity(context)
    val owner = observedLifecycle ?: activity?.lifecycle
    val resumed = owner?.currentState?.isAtLeast(Lifecycle.State.RESUMED) == true
    val isActive = !closed && attached && aggregatedVisible && resumed
    session.updateActivity(isActive, activityWide = !isActive && activityIsPausing(activity))
  }

  override fun updateProps(props: Map<String, Any?>) {
    BrownfieldRuntime.checkMainThread()
    val session = session
    if (session == null) current = current.withProps(props) else session.updateProps(props)
  }

  override fun retry() {
    BrownfieldRuntime.checkMainThread()
    session?.retry()
  }

  override fun close() {
    BrownfieldRuntime.checkMainThread()
    if (closed) return
    closed = true
    removeCallbacks(openAfterRestore)
    stopObservingLifecycleOwner()
    val session = session
    if (session != null) {
      session.close()
      return
    }
    // Never opened: report described → closed and never open.
    Commands.run { resolveListener()?.onSurfaceStateChanged(this, SurfaceState.Closed) }
  }

  /** Closes this host when its Activity or Fragment view goes away for good, unless it was attached again. */
  private fun observeLifecycleOwner() {
    val lifecycle = findViewTreeLifecycleOwner()?.lifecycle
    val activityLifecycle = if (lifecycle == null) findActivity(context)?.lifecycle else null
    val plainActivity = if (lifecycle == null && activityLifecycle == null) findAnyActivity(context) else null
    if (lifecycle === observedLifecycle && activityLifecycle === observedActivityLifecycle && plainActivity === observedPlainActivity) return
    stopObservingLifecycleOwner()
    observedLifecycle = lifecycle
    lifecycle?.addObserver(lifecycleObserver)
    observedActivityLifecycle = activityLifecycle
    activityLifecycle?.addObserver(activityLifecycleObserver)
    observedPlainActivity = plainActivity
    stopObservingPlainActivity = plainActivity?.let { PlainActivities.observe(it) { updateActivity() } }
  }

  private fun stopObservingLifecycleOwner() {
    observedLifecycle?.removeObserver(lifecycleObserver)
    observedLifecycle = null
    observedActivityLifecycle?.removeObserver(activityLifecycleObserver)
    observedActivityLifecycle = null
    stopObservingPlainActivity?.invoke()
    stopObservingPlainActivity = null
    observedPlainActivity = null
  }

  private fun lifecycleOwnerDestroyed() {
    stopObservingLifecycleOwner()
    val activity = findActivity(context)
    if (activity?.isChangingConfigurations == true) {
      leaveForRecreation(activity)
      return
    }
    closeUnlessAttachedNextTurn()
  }

  /**
   * The Activity is being re-created: this view is done, and its [state] is `closed` from now on. Its session stays
   * in the store for the view the new Activity builds with the same descriptor, which takes it over with its React
   * tree. A session nobody takes over is closed at the Activity's next re-creation, or when the Activity finishes.
   *
   * The listener is not told. A listener often leaves the screen when its surface closes (`finish()`, a fragment
   * pop), and during a re-creation that call reaches the new Activity: `finish()` finishes it, and a fragment
   * transaction throws because the state is saved.
   */
  private fun leaveForRecreation(activity: FragmentActivity) {
    if (closed) return
    val session = session
    val store = session?.store
    // Without a store the session cannot outlive this view: detaching closes it (onDetachedFromWindow).
    if (session != null && store == null) return
    closed = true
    removeCallbacks(openAfterRestore)
    if (session != null && store != null) {
      current = session.descriptor
      this.session = null
      store.release(session, this, activity)
    }
  }

  private fun closeUnlessAttachedNextTurn() {
    if (closed) return
    mainHandler.post { if (!isAttachedToWindow && !closed) close() }
  }

  override fun onSaveInstanceState(): Parcelable = SavedState(super.onSaveInstanceState(), descriptor.toJson())

  override fun onRestoreInstanceState(state: Parcelable?) {
    if (state !is SavedState) {
      super.onRestoreInstanceState(state)
      return
    }
    super.onRestoreInstanceState(state.superState)
    val saved = SurfaceDescriptor.fromJson(state.descriptorJson)
    val session = session
    if (session == null) current = saved else if (session.descriptor.id == saved.id) session.restore(saved)
  }

  private fun obtainSession(): SurfaceSession {
    val store = store()
    val session = store?.session(current, this) ?: SurfaceSession(current)
    session.owner = this
    session.listener = ::resolveListener
    pendingFallbackFactory?.let { session.fallbackViewFactory = it }
    this.session = session
    session.announceStateToNewOwner()
    return session
  }

  private fun store(): SurfaceSessionStore? {
    val owner = findViewTreeViewModelStoreOwner() ?: return null
    return ViewModelProvider(owner)[SurfaceSessionStore::class.java]
  }

  private fun resolveListener(): SurfaceHostListener? =
    listener ?: findAnyActivity(context) as? SurfaceHostListener ?: BrownfieldRuntime.defaultSurfaceListener

  /** The Activity [context] belongs to, whatever its class; [findActivity] takes only a `FragmentActivity`. */
  private fun findAnyActivity(context: Context): Activity? {
    var next: Context? = context
    while (next != null) {
      if (next is Activity) return next
      next = (next as? ContextWrapper)?.baseContext
    }
    return null
  }

  private inner class ViewContainer : SurfaceContainer {
    override val view: ViewGroup
      get() = this@SurfaceHostView

    override val activity: FragmentActivity?
      get() = findActivity(context)

    override fun embed(controller: HybridViewController) {
      val root = controller.rootState.view
      if (root.parent === this@SurfaceHostView) return
      (root.parent as? ViewGroup)?.removeView(root)
      addView(root, 0, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    }

    override fun remove(controller: HybridViewController) {
      val root = controller.rootState.view
      if (root.parent === this@SurfaceHostView) removeView(root)
    }
  }

  private class SavedState : BaseSavedState {
    val descriptorJson: String

    constructor(superState: Parcelable?, descriptorJson: String) : super(superState) {
      this.descriptorJson = descriptorJson
    }

    private constructor(parcel: Parcel) : super(parcel) {
      descriptorJson = checkNotNull(parcel.readString())
    }

    override fun writeToParcel(out: Parcel, flags: Int) {
      super.writeToParcel(out, flags)
      out.writeString(descriptorJson)
    }

    companion object {
      @JvmField
      val CREATOR =
        object : Parcelable.Creator<SavedState> {
          override fun createFromParcel(source: Parcel) = SavedState(source)

          override fun newArray(size: Int) = arrayOfNulls<SavedState>(size)
        }
    }
  }
}

private val mainHandler by lazy { Handler(Looper.getMainLooper()) }

internal fun findActivity(context: Context): FragmentActivity? {
  var next: Context? = context
  while (next != null) {
    if (next is FragmentActivity) return next
    next = (next as? ContextWrapper)?.baseContext
  }
  return null
}
