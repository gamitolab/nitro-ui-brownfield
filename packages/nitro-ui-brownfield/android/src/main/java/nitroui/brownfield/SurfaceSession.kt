package nitroui.brownfield

import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.annotation.RestrictTo
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ViewModel
import java.lang.ref.WeakReference
import com.margelo.nitro.brownfield.SurfaceMountRequest
import com.margelo.nitro.core.callSync
import com.margelo.nitro.renderer.HybridViewController
import com.margelo.nitro.renderer.NitroHost

/**
 * Where a session shows its renderer controller: the container of a host and how to embed into it.
 * Kotlin `internal` is public in bytecode, so it is also restricted for Java callers.
 */
@RestrictTo(RestrictTo.Scope.LIBRARY)
internal interface SurfaceContainer {
  val view: ViewGroup
  val activity: FragmentActivity?

  /** Puts the controller's root view into [view]. Called again after the container was re-created. */
  fun embed(controller: HybridViewController)

  /** Takes the controller's root view out of [view]. */
  fun remove(controller: HybridViewController)
}

/**
 * The part of a surface that outlives its host's views and instances: the descriptor, the state
 * machine, the renderer controller and its [NitroHost]. A [SurfaceSessionStore]
 * keeps it across configuration changes and back-stack view destruction.
 *
 * [open], [retry], [close] and [updateProps] are the app's commands: issued while a library
 * transition runs (for example from a listener callback), they run on the next main-looper turn
 * ([Commands]). The `…Now` members are the transitions themselves, for the library's own use.
 */
internal class SurfaceSession(descriptor: SurfaceDescriptor) {
  var descriptor = descriptor
    private set

  var state: SurfaceState = SurfaceState.Described
    private set

  /** The host currently showing this session; receives notifications through [listener]. */
  var owner: SurfaceHost? = null
  var listener: (() -> SurfaceHostListener?) = { null }
  var fallbackViewFactory: ((android.content.Context, SurfaceFailure) -> View)? = null
    set(value) {
      field = value
      hideFallback()
      if (state is SurfaceState.Failed) showFallback()
    }

  /** The store that handed out this session, if any; a closed session leaves it. */
  var store: SurfaceSessionStore? = null

  private var container: SurfaceContainer? = null
  private var nitroHost: NitroHost? = null
  private var controller: HybridViewController? = null
  private var fallbackView: View? = null
  private var observedActivity: FragmentActivity? = null
  private var activityObserver: DefaultLifecycleObserver? = null
  /** The mount request was sent to JavaScript for the current controller. */
  private var mountSent = false
  /** Waiting for the container to get a size: the first render lays out against it. */
  private var mountPending = false
  private var mountStart = 0L
  private var bootTimings: List<StageTiming> = emptyList()
  private var timingsReported = false

  private val activityTracker = SurfaceActivityTracker()

  /** Whether a host shows this session as the active surface, and its activation order ([SurfaceActivity]). */
  val activity: SurfaceActivity
    get() = activityTracker.activity

  private val layoutListener =
    View.OnLayoutChangeListener { view, left, top, right, bottom, _, _, _, _ ->
      if (right - left > 0 && bottom - top > 0) Commands.transition { containerDidLayout(view) }
    }

  /** Shows this session in [container]: re-embeds a live controller, or keeps a pending mount waiting. */
  fun attachContainer(container: SurfaceContainer) {
    if (this.container !== container) detachContainer()
    BrownfieldLog.noteContext(container.view.context)
    this.container = container
    container.view.addOnLayoutChangeListener(layoutListener)
    container.activity?.let(::attachActivity)
    val controller = controller
    if (controller != null) {
      container.embed(controller)
      nitroHost?.let { controller.attach(it, container.view) }
    }
    if (state is SurfaceState.Failed) showFallback()
    if (mountPending) containerDidLayout(container.view)
  }

  /** The container's view is going away (back stack, configuration change). The surface stays as it is. */
  fun detachContainer() {
    val current = container ?: return
    current.view.removeOnLayoutChangeListener(layoutListener)
    hideFallback()
    container = null
  }

  /**
   * Called by the hosts with their current facts (main thread). Does not change [state]: being covered is not a
   * transition. [activityWide]: the host stops being active only because its whole Activity pauses.
   */
  fun updateActivity(isActive: Boolean, activityWide: Boolean) {
    if (!activityTracker.update(isActive, activityWide, BrownfieldRuntime::nextActivationOrder)) return
    BrownfieldRuntime.surfaceActivityChanged(this)
    sendActivityToJavaScript()
  }

  /** True while another host than [host] shows this session (its container is attached). */
  fun isShownByAnotherHost(host: SurfaceHost): Boolean = owner != null && owner !== host && container != null

  /**
   * A new host instance (configuration change) took over this session: tells its listener the
   * current state once, since no transition will happen for it. Nothing for a session not opened yet.
   */
  fun announceStateToNewOwner() {
    if (state == SurfaceState.Described) return
    val owner = owner ?: return
    Commands.transition { listener()?.onSurfaceStateChanged(owner, state) }
  }

  // Commands (deferred when issued during a transition)

  fun open() = Commands.run(::openNow)

  fun retry() = Commands.run(::retryNow)

  fun close() = Commands.run(::closeNow)

  /**
   * Validates the props at once (throws [IllegalArgumentException] if they are invalid), then
   * stores them and sends them to JavaScript once the root exists; issued during a transition, that
   * happens on the next turn, followed by [then]. A failed surface keeps them for its next mount, so
   * [retry] can render corrected props.
   */
  fun updateProps(props: Map<String, Any?>, then: () -> Unit = {}) {
    val updated = descriptor.withProps(props)
    Commands.run {
      applyProps(updated)
      then()
    }
  }

  // Transitions

  /** described → mounting (also after a runtime restart). Later re-attachments do not remount. A live id held by another host fails it. */
  fun openNow() {
    if (state != SurfaceState.Described) return
    if (!BrownfieldRuntime.register(this)) {
      failAsDuplicate()
      return
    }
    begin()
  }

  /** Retry: failed → mounting. Boot causes discard the failed runtime so a new one is created. */
  private fun retryNow() {
    val failed = state as? SurfaceState.Failed ?: return
    hideFallback()
    // A host that failed as a duplicate opens once the other host released the id.
    if (!BrownfieldRuntime.register(this)) {
      failAsDuplicate()
      return
    }
    if (failed.failure.cause.isBootCause) BrownfieldRuntime.discardFailedRuntime()
    begin()
  }

  /** Close: any state → closed. Idempotent. */
  private fun closeNow() {
    if (state == SurfaceState.Closed) return
    unmountJavaScriptRoot()
    removeController()
    hideFallback()
    mountPending = false
    BrownfieldRuntime.unregister(this)
    store?.forget(this)
    store = null
    nitroHost?.let { host -> observedActivity?.let { host.detach(it) } }
    nitroHost?.clearAttachments()
    stopObservingActivity()
    observedActivity = null
    setState(SurfaceState.Closed)
  }

  private fun applyProps(updated: SurfaceDescriptor) {
    when (state) {
      SurfaceState.Described,
      SurfaceState.Mounting,
      SurfaceState.Live,
      is SurfaceState.Failed -> Unit
      else -> return
    }
    descriptor = updated
    if (!mountSent) return
    val handlers = BrownfieldRuntime.handlers ?: return
    try {
      handlers.update.callSync(updated.id, updated.propsJson)
    } catch (error: Throwable) {
      BrownfieldLog.w("[brownfield] update of ${updated.id} threw: $error")
    }
  }

  /** Replaces the descriptor of a session that has not opened yet (restored saved state, same id). */
  fun restore(saved: SurfaceDescriptor) {
    require(saved.id == descriptor.id) { "A session keeps its id." }
    if (state == SurfaceState.Described) descriptor = saved
  }

  /** Runtime restart, first half: the runtime is about to be replaced. Drops the root and goes back to described. */
  fun detachForRuntimeReplacement() {
    unmountJavaScriptRoot()
    removeController()
    mountPending = false
    setState(SurfaceState.Described)
  }

  // Reports from JavaScript

  fun jsReportedReady() {
    if (state != SurfaceState.Mounting) return
    val ms = BrownfieldRuntime.since(mountStart)
    BrownfieldLog.i("[brownfield] stage=mount ms=${BrownfieldRuntime.format(ms)} surface=${descriptor.id}")
    setState(SurfaceState.Live)
    reportTimings(StageOutcome.Ran(ms))
  }

  fun jsReportedFailure(cause: SurfaceFailureReason, message: String) {
    if (state != SurfaceState.Mounting && state != SurfaceState.Live) return
    val mount = if (state == SurfaceState.Mounting) StageOutcome.Failed(BrownfieldRuntime.since(mountStart)) else null
    // JavaScript already unmounted the root of a failed surface.
    mountSent = false
    fail(SurfaceFailure(cause, message, null), mount)
  }

  // Private

  private fun begin() {
    mountSent = false
    timingsReported = false
    setState(SurfaceState.Mounting)
    // Null: a boot is running; runtimeBooted continues when it ends.
    val (timings, failure) = BrownfieldRuntime.ensureReady(this) ?: return
    runtimeBooted(timings, failure)
  }

  /** Stages 1-3 ended (now or, for a session that waited for a running boot, later): fail or wait for a sized container. */
  fun runtimeBooted(timings: List<StageTiming>, failure: SurfaceFailure?) {
    if (state != SurfaceState.Mounting) return
    bootTimings = timings
    if (failure != null) {
      fail(failure, StageOutcome.NotReached)
      return
    }
    mountPending = true
    container?.view?.let(::containerDidLayout)
  }

  private fun containerDidLayout(view: View) {
    if (!mountPending || view !== container?.view || view.width == 0 || view.height == 0) return
    mountPending = false
    mount()
  }

  /** Stage 4: creates the renderer controller, embeds its view, and asks JavaScript to render into it. */
  private fun mount() {
    if (state != SurfaceState.Mounting) return
    val container = container ?: run {
      mountPending = true
      return
    }
    val handlers = BrownfieldRuntime.handlers
    if (handlers == null) {
      fail(SurfaceFailure(SurfaceFailureReason.SurfaceNotRegistered, "nitro-ui-brownfield was not evaluated by the app bundle", null), StageOutcome.NotReached)
      return
    }
    val host = host(container.view.context)
    container.activity?.let(::attachActivity)
    val controller =
      try {
        HybridViewController()
      } catch (error: Throwable) {
        fail(SurfaceFailure(SurfaceFailureReason.RenderException, error.message ?: error.toString(), null), StageOutcome.NotReached)
        return
      }
    this.controller = controller
    container.embed(controller)
    // Size the root before mounting: a synchronous first render lays out against this frame.
    controller.attach(host, container.view)
    val request = SurfaceMountRequest(descriptor.id, descriptor.name, descriptor.propsJson)
    mountStart = BrownfieldRuntime.now()
    mountSent = true
    try {
      // The first commit, and so reportReady or reportFailed, may arrive during this call or later.
      handlers.mount.callSync(request, controller)
      BrownfieldLog.i(
        "[brownfield] mount call returned ms=${BrownfieldRuntime.format(BrownfieldRuntime.since(mountStart))} surface=${descriptor.id} live=${if (state == SurfaceState.Live) "yes" else "no"}",
      )
    } catch (error: Throwable) {
      if (state != SurfaceState.Mounting) return
      unmountJavaScriptRoot()
      fail(SurfaceFailure(SurfaceFailureReason.RenderException, error.message ?: error.toString(), null), StageOutcome.Failed(BrownfieldRuntime.since(mountStart)))
      return
    }
    // Seeds JavaScript's view of this surface's activity for the new root; later changes follow from updateActivity.
    sendActivityToJavaScript()
  }

  /** Tells JavaScript this session's activity, once its root was mounted and while it holds its id. */
  private fun sendActivityToJavaScript() {
    if (!mountSent || !BrownfieldRuntime.holds(this)) return
    JavaScriptObservers.sendSurfaceActivity(descriptor.id, activity.isActive)
  }

  /** The session's NitroHost. It needs only an application context, so it also exists before `configure`. */
  private fun host(context: android.content.Context): NitroHost = nitroHost ?: NitroHost(context.applicationContext).also { nitroHost = it }

  private fun attachActivity(activity: FragmentActivity) {
    val host = host(activity)
    host.attach(activity)
    if (observedActivity === activity) return
    stopObservingActivity()
    observedActivity = activity
    // Each Activity instance releases the host when it is destroyed (the host contract); the next one attaches it again.
    val observer =
      object : DefaultLifecycleObserver {
        override fun onDestroy(owner: LifecycleOwner) {
          host.detach(activity)
          if (observedActivity === activity) {
            observedActivity = null
            activityObserver = null
          }
        }
      }
    activityObserver = observer
    activity.lifecycle.addObserver(observer)
  }

  /**
   * Removes the lifecycle observer. It holds this session and its NitroHost, so a closed session left
   * registered on a long-lived Activity stayed reachable for that Activity's whole life.
   */
  private fun stopObservingActivity() {
    val observer = activityObserver ?: return
    observedActivity?.lifecycle?.removeObserver(observer)
    activityObserver = null
  }

  /** described → mounting → failed with `duplicateSurfaceId`: another open host holds this id. Nothing reaches JavaScript. */
  private fun failAsDuplicate() {
    mountSent = false
    timingsReported = false
    bootTimings = BrownfieldRuntime.notReached
    setState(SurfaceState.Mounting)
    if (state != SurfaceState.Mounting) return
    fail(SurfaceFailure(SurfaceFailureReason.DuplicateSurfaceId(descriptor.id), "Surface id ${descriptor.id} is already open in another host", null), StageOutcome.NotReached)
  }

  private fun fail(failure: SurfaceFailure, mount: StageOutcome?) {
    BrownfieldLog.w("[brownfield] surface ${descriptor.id} (${descriptor.name}) failed: $failure")
    mountPending = false
    removeController()
    setState(SurfaceState.Failed(failure))
    showFallback()
    if (mount != null) reportTimings(mount)
  }

  private fun reportTimings(mount: StageOutcome) {
    if (timingsReported) return
    val owner = owner ?: return
    timingsReported = true
    val timings = SurfaceTimings(descriptor.id, bootTimings, StageTiming(BootStage.MOUNT, mount))
    Commands.transition { listener()?.onSurfaceTimings(owner, timings) }
  }

  private fun setState(newState: SurfaceState) {
    if (newState == state) return
    state = newState
    val owner = owner ?: return
    Commands.transition { listener()?.onSurfaceStateChanged(owner, newState) }
  }

  private fun unmountJavaScriptRoot() {
    if (!mountSent) return
    mountSent = false
    val handlers = BrownfieldRuntime.handlers ?: return
    try {
      handlers.unmount.callSync(descriptor.id)
    } catch (error: Throwable) {
      BrownfieldLog.w("[brownfield] unmount of ${descriptor.id} threw: $error")
    }
  }

  private fun removeController() {
    val controller = controller ?: return
    container?.remove(controller)
    val root = controller.rootState.view
    (root.parent as? ViewGroup)?.removeView(root)
    this.controller = null
  }

  private fun showFallback() {
    val failed = state as? SurfaceState.Failed ?: return
    val factory = fallbackViewFactory ?: return
    val container = container ?: return
    if (fallbackView != null) return
    val view = factory(container.view.context, failed.failure)
    container.view.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    fallbackView = view
  }

  private fun hideFallback() {
    val view = fallbackView ?: return
    (view.parent as? ViewGroup)?.removeView(view)
    fallbackView = null
  }
}

/** Keeps sessions across configuration changes, keyed by descriptor id. Clearing it closes them. */
internal class SurfaceSessionStore : ViewModel() {
  private val sessions = LinkedHashMap<String, SurfaceSession>()

  /**
   * The session of [descriptor]'s id for [host]: the stored one when it is free or [host] takes it
   * over (a new host instance after a configuration change), else a new one. A session another host
   * still shows is never handed out twice: [host] then gets a session of its own, not
   * stored, which fails with `duplicateSurfaceId` when it opens.
   */
  fun session(descriptor: SurfaceDescriptor, host: SurfaceHost): SurfaceSession {
    val existing = sessions[descriptor.id]
    if (existing != null && existing.state != SurfaceState.Closed) {
      if (existing.isShownByAnotherHost(host)) return SurfaceSession(descriptor)
      released.remove(existing)
      return existing
    }
    val session = SurfaceSession(descriptor)
    session.store = this
    sessions[descriptor.id] = session
    return session
  }

  /** Drops [session], and only that one: another session may be stored under the same id. */
  fun forget(session: SurfaceSession) {
    released.remove(session)
    if (sessions[session.descriptor.id] === session) sessions.remove(session.descriptor.id)
  }

  /** Sessions whose host left at a re-creation of the Activity and that no host has taken over since. */
  private val released = LinkedHashSet<SurfaceSession>()
  private var recreating: WeakReference<Any>? = null

  /**
   * [host] leaves [session] because [activity] is being re-created. The session stays for the host the new Activity
   * builds with the same descriptor, even when it builds it late. Sessions left at an earlier re-creation and never
   * taken over are closed now: a screen that builds its host with a new descriptor each time then keeps one
   * surface it no longer shows, not one more per re-creation.
   */
  fun release(session: SurfaceSession, host: SurfaceHost, activity: Any) {
    if (recreating?.get() !== activity) {
      recreating = WeakReference(activity)
      val abandoned = released.toList()
      released.clear()
      for (old in abandoned) old.close()
    }
    if (session.owner === host) session.owner = null
    if (session.state != SurfaceState.Closed) released.add(session)
  }

  override fun onCleared() {
    val all = sessions.values.toList()
    sessions.clear()
    released.clear()
    for (session in all) session.close()
  }
}

/**
 * The host's Activity is pausing or being re-created as a whole, not only this host: app to background, another
 * Activity on top, configuration change, split-screen entry. A surface that stops being active for that reason keeps
 * its activation order ([SurfaceActivity.activatedAt]) for its next activation.
 */
internal fun activityIsPausing(activity: FragmentActivity?): Boolean =
  activity == null || activity.isChangingConfigurations || !activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
