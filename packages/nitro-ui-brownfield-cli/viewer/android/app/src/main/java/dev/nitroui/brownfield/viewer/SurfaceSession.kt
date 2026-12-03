package dev.nitroui.brownfield.viewer

import java.lang.ref.WeakReference
import java.util.UUID
import nitroui.brownfield.BootReport
import nitroui.brownfield.BrownfieldRuntime
import nitroui.brownfield.BrownfieldRuntimeListener
import nitroui.brownfield.RuntimeState
import nitroui.brownfield.StageOutcome
import nitroui.brownfield.StageTiming
import nitroui.brownfield.SurfaceDescriptor
import nitroui.brownfield.SurfaceHost
import nitroui.brownfield.SurfaceHostListener
import nitroui.brownfield.SurfaceState
import nitroui.brownfield.SurfaceTimings

/**
 * The open surface of the detail screen: the props last applied and the hosts showing it, in whichever frame.
 *
 * Hosts are created from a descriptor restored from JSON (`SurfaceDescriptor.fromJson`), the public restore path of
 * the untyped descriptor; nothing constructs a surface by name. "Apply" sends the new props to every
 * open host with `updateProps`: the surface re-renders with the same id, without a remount.
 *
 * Main thread only. Shared by the detail screen and its full-screen frame through [SurfaceSessions].
 */
class SurfaceSession(val name: String, props: Map<String, Any?>) {
  var applied: Map<String, Any?> = props
    private set
  var error: String? = null
    private set
  /** Per host id: how many mount reports it sent. One per mount, so it stays 1 across updates. */
  val mounts = mutableMapOf<String, Int>()
  val states = mutableMapOf<String, String>()
  private val hosts = linkedMapOf<String, Pair<WeakReference<SurfaceHost>, String>>()
  /** Called after anything above changed. */
  var onChange: (() -> Unit)? = null

  /** A descriptor with a new id for the applied props, through the public restore path. */
  fun makeDescriptor(): SurfaceDescriptor? {
    val json = jsonText(mapOf("v" to 1.0, "id" to UUID.randomUUID().toString().lowercase(), "name" to name, "props" to applied))
    return try {
      SurfaceDescriptor.fromJson(json)
    } catch (failure: IllegalArgumentException) {
      error = "The descriptor was refused: ${failure.message}"
      onChange?.invoke()
      null
    }
  }

  /** The listener a host of [frame] reports to. */
  fun listener(frame: String): SurfaceHostListener =
    object : SurfaceHostListener {
      override fun onSurfaceStateChanged(host: SurfaceHost, state: SurfaceState) {
        states[host.descriptor.id] = describe(state)
        onChange?.invoke()
      }

      override fun onSurfaceTimings(host: SurfaceHost, timings: SurfaceTimings) {
        mounts[timings.surfaceId] = (mounts[timings.surfaceId] ?: 0) + 1
        TimingsStore.record(timings, name, frame)
        onChange?.invoke()
      }
    }

  fun register(host: SurfaceHost, frame: String) {
    hosts[host.descriptor.id] = WeakReference(host) to frame
    states[host.descriptor.id] = describe(host.state)
    onChange?.invoke()
  }

  fun unregister(host: SurfaceHost) {
    hosts.remove(host.descriptor.id)
    host.close()
    onChange?.invoke()
  }

  /** Updates the props of every open host. Returns false (and sets [error]) when the library refuses them. */
  fun apply(props: Map<String, Any?>): Boolean {
    for ((reference, _) in hosts.values) {
      val host = reference.get() ?: continue
      try {
        host.updateProps(props)
      } catch (failure: IllegalArgumentException) {
        error = "updateProps was refused: ${failure.message}"
        onChange?.invoke()
        return false
      }
    }
    applied = props
    error = null
    onChange?.invoke()
    return true
  }

  /** Closes the hosts of every frame but [frame] (all of them when null). */
  fun closeHosts(except: String? = null) {
    val leaving = hosts.filterValues { it.second != except }
    for ((id, entry) in leaving) {
      hosts.remove(id)
      entry.first.get()?.close()
    }
    onChange?.invoke()
  }

  val openHostIds: List<String>
    get() = hosts.filterValues { it.first.get() != null }.keys.sorted()

  companion object {
    fun describe(state: SurfaceState): String =
      when (state) {
        SurfaceState.Described -> "described"
        SurfaceState.Mounting -> "mounting"
        SurfaceState.Live -> "live"
        is SurfaceState.Failed -> "failed(${state.failure.cause.serialized})"
        SurfaceState.Closed -> "closed"
        SurfaceState.Suspended -> "suspended"
      }
  }
}

/** The session of each open detail screen, by surface name, so the full-screen frame reaches the same one. */
object SurfaceSessions {
  private val sessions = mutableMapOf<String, SurfaceSession>()

  fun obtain(entry: SurfaceEntry): SurfaceSession = sessions.getOrPut(entry.name) { SurfaceSession(entry.name, entry.initialProps) }

  fun get(name: String): SurfaceSession? = sessions[name]

  fun remove(name: String) {
    sessions.remove(name)?.closeHosts()
  }
}

/**
 * The boot stages of the runtime and the mount of every surface opened, as the library reports them
 * (`BrownfieldRuntimeListener`, `SurfaceHostListener`); outcomes are shown as reported (`ran`, `mergedInto`, …).
 */
object TimingsStore : BrownfieldRuntimeListener {
  data class Mount(val surface: String, val frame: String, val surfaceId: String, val outcome: StageOutcome)

  var boot: List<StageTiming> = emptyList()
    private set
  var runtimeState = "notStarted"
    private set
  val mounts = mutableListOf<Mount>()
  val observers = mutableListOf<() -> Unit>()

  override fun onRuntimeStateChanged(state: RuntimeState) {
    runtimeState =
      when (state) {
        RuntimeState.NotStarted -> "notStarted"
        is RuntimeState.Booting -> "booting(${state.stage.serialized})"
        RuntimeState.Ready -> "ready"
        is RuntimeState.Failed -> "failed(${state.failure.cause.serialized})"
      }
    notifyObservers()
  }

  override fun onBootFinished(report: BootReport) {
    boot = report.stages
    notifyObservers()
  }

  fun record(timings: SurfaceTimings, surface: String, frame: String) {
    if (boot.isEmpty()) BrownfieldRuntime.lastBootReport?.let { boot = it.stages }
    mounts.add(0, Mount(surface, frame, timings.surfaceId, timings.mount.outcome))
    notifyObservers()
  }

  private fun notifyObservers() = observers.toList().forEach { it() }

  fun describe(outcome: StageOutcome): String =
    when (outcome) {
      is StageOutcome.Ran -> "ran ${"%.1f".format(java.util.Locale.ROOT, outcome.durationMs)} ms"
      StageOutcome.AlreadyDone -> "alreadyDone"
      is StageOutcome.MergedInto -> "mergedInto ${outcome.stage.serialized}"
      is StageOutcome.Failed -> "failed ${"%.1f".format(java.util.Locale.ROOT, outcome.durationMs)} ms"
      StageOutcome.NotReached -> "notReached"
    }
}

/**
 * Extension point for the simulated host: a surface's calls to the app, answered with editable values generated from
 * the contract. Those calls belong to the channels between the app and the surfaces, which are not built yet: when the contract gains channels, the viewer data will carry a form per channel and an implementation of this
 * interface will answer each call from those values. Nothing implements it now (the iOS viewer has the same protocol).
 */
interface ViewerHostSimulator {
  /** Answers a call from a surface to the app on [channel] with the value the viewer's form holds for it. */
  fun answer(channel: String, request: Any?): Any?
}
