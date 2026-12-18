package nitroui.brownfield

import android.app.Activity
import android.app.Application
import android.os.Bundle
import androidx.annotation.RestrictTo
import java.util.WeakHashMap

/**
 * Whether each Activity is resumed, for Activities that have no `Lifecycle` to ask (a plain `android.app.Activity`),
 * without Android classes. Fed by [PlainActivities] from `Application.ActivityLifecycleCallbacks`; holds its keys
 * weakly. Kotlin `internal` is public in bytecode, so it is also restricted for Java callers.
 */
@RestrictTo(RestrictTo.Scope.LIBRARY)
internal class ResumedStates<K : Any> {
  private val resumed = WeakHashMap<K, Boolean>()
  private val observers = WeakHashMap<K, MutableList<() -> Unit>>()

  /**
   * Whether [key] is resumed. An Activity created after the callbacks were registered is known from its creation; one
   * never heard of (it was resumed before they were registered, for example a host opened before
   * `BrownfieldRuntime.configure`) counts as resumed until its next pause.
   */
  fun isResumed(key: K): Boolean = resumed[key] ?: true

  fun created(key: K) {
    resumed[key] = false
  }

  fun resumed(key: K) = set(key, true)

  fun paused(key: K) = set(key, false)

  /** The Activity is gone: forgets it and its observers. */
  fun destroyed(key: K) {
    resumed.remove(key)
    observers.remove(key)
  }

  /** Calls [observer] after each resume and pause of [key]. Returns the function that stops it. */
  fun observe(key: K, observer: () -> Unit): () -> Unit {
    observers.getOrPut(key) { mutableListOf() }.add(observer)
    return { observers[key]?.remove(observer) }
  }

  private fun set(key: K, value: Boolean) {
    resumed[key] = value
    observers[key]?.toList()?.forEach { it() }
  }
}

/**
 * Follows every Activity of the app through `Application.ActivityLifecycleCallbacks`, for hosts in an Activity that is
 * not a `FragmentActivity` and has no view-tree `LifecycleOwner` above them. Registered by
 * `BrownfieldRuntime.configure`, so Activities created later are known from their creation, and by the first such host.
 * Main thread only.
 */
@RestrictTo(RestrictTo.Scope.LIBRARY)
internal object PlainActivities : Application.ActivityLifecycleCallbacks {
  private val states = ResumedStates<Activity>()
  private var registeredOn: Application? = null

  fun register(application: Application) {
    if (registeredOn === application) return
    registeredOn?.unregisterActivityLifecycleCallbacks(this)
    registeredOn = application
    application.registerActivityLifecycleCallbacks(this)
  }

  fun isResumed(activity: Activity): Boolean = states.isResumed(activity)

  /**
   * The Activity is pausing or being re-created as a whole: a host that stops being active for that reason keeps its
   * order, as [activityIsPausing] says for a `FragmentActivity`.
   */
  fun isPausing(activity: Activity): Boolean = activity.isChangingConfigurations || !states.isResumed(activity)

  fun observe(activity: Activity, observer: () -> Unit): () -> Unit {
    register(activity.application)
    return states.observe(activity, observer)
  }

  override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = states.created(activity)

  override fun onActivityResumed(activity: Activity) = states.resumed(activity)

  override fun onActivityPaused(activity: Activity) = states.paused(activity)

  override fun onActivityDestroyed(activity: Activity) = states.destroyed(activity)

  override fun onActivityStarted(activity: Activity) = Unit

  override fun onActivityStopped(activity: Activity) = Unit

  override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
}

