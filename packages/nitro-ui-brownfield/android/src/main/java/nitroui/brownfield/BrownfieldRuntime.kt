package nitroui.brownfield

import android.app.Application
import android.os.Looper
import android.os.SystemClock
import androidx.annotation.RestrictTo
import com.margelo.nitro.brownfield.SurfaceMountRequest
import com.margelo.nitro.core.Callback
import com.margelo.nitro.renderer.HybridApplication
import com.margelo.nitro.renderer.HybridViewControllerSpec
import com.margelo.nitro.renderer.NitroHost
import com.margelo.nitroui.runtime.JSRuntime
import java.io.FileNotFoundException
import java.lang.ref.WeakReference
import java.util.concurrent.CopyOnWriteArrayList

/**
 * The JavaScript handlers `nitro-ui-brownfield` installs when the app bundle imports it. Kotlin
 * `internal` is public in bytecode, so it is also restricted for Java callers.
 */
@RestrictTo(RestrictTo.Scope.LIBRARY)
internal class SurfaceHandlers(
  val mount: Callback<(request: SurfaceMountRequest, controller: HybridViewControllerSpec) -> Unit>,
  val update: Callback<(surfaceId: String, propsJson: String) -> Unit>,
  val unmount: Callback<(surfaceId: String) -> Unit>,
)

/**
 * Owns the one Nitro UI runtime of the process and boots it in stages. It uses
 * [JSRuntime] directly: no `NitroActivity` owns the app. Main thread only: every public member
 * throws [IllegalStateException] on another thread.
 *
 * Commands issued from inside one of the library's own transitions (for example from a
 * [BrownfieldRuntimeListener] or [SurfaceHostListener] callback) run on the next main-looper turn,
 * in call order; see [BrownfieldRuntimeListener].
 */
object BrownfieldRuntime {
  internal const val TAG = BrownfieldLog.TAG

  /** Error message the bundler's generated app chunk throws when the static framework does not match. */
  internal const val FINGERPRINT_MESSAGE = "Rebuild the app and its bytecode with the same native framework."

  private val bootStages = listOf(BootStage.CREATE_HERMES, BootStage.PREPARE_BYTECODE, BootStage.EVALUATE)
  private val alreadyDone = bootStages.map { StageTiming(it, StageOutcome.AlreadyDone) }
  internal val notReached = bootStages.map { StageTiming(it, StageOutcome.NotReached) }

  private var application: Application? = null
  private var bundle: BundleSource? = null
  private var policy = BootPolicy.LAZY
  private var jsRuntime: JSRuntime? = null
  /** A boot is running: it must never be entered again from inside itself. */
  private var bootInProgress = false
  /**
   * The development client's Reload (`Application.reloadRuntime()`), posted by the renderer: replaces the runtime.
   * A paired development build downloads the scripts again first, so the reload runs the edited code.
   */
  private val reload: () -> Unit = { if (development?.reload() != true) restart() }
  /** Development loading: only in Debug source builds and the dev variant ([Development]). */
  internal val development: Development? by lazy { Development.find() }
  /** Setup of modules Nitro UI ties to `NitroActivity`: only in a packaged artifact ([ModuleSetup]). */
  private val moduleSetup: ModuleSetup? by lazy { ModuleSetup.find() }
  /**
   * Registered on the application at the first `configure`. Closed surfaces are garbage the JavaScript engine has not
   * collected yet: under memory pressure, ask for that collection, so a host gets the memory back without wiring
   * anything. Does nothing while no runtime exists.
   */
  private val memoryPressure = MemoryPressureCallbacks { jsRuntime?.handleMemoryPressure() }
  private val sessions = LinkedHashMap<String, WeakReference<SurfaceSession>>()
  private val listeners = CopyOnWriteArrayList<BrownfieldRuntimeListener>()
  /** Sessions opened while a boot was running (for example from a runtime listener). */
  private val waiting = mutableListOf<SurfaceSession>()

  internal var handlers: SurfaceHandlers? = null
    private set

  var state: RuntimeState = RuntimeState.NotStarted
    private set(value) {
      if (field == value) return
      field = value
      Commands.transition { for (listener in listeners) listener.onRuntimeStateChanged(value) }
    }

  var lastBootReport: BootReport? = null
    private set

  /** Process-level fallback listener for hosts restored without one. */
  var defaultSurfaceListener: SurfaceHostListener? = null
    set(value) {
      checkMainThread()
      field = value
    }

  internal val isConfigured: Boolean
    get() = application != null

  /**
   * Normally called in `Application.onCreate`. Hosts opened earlier (for example a
   * [SurfaceFragment] restored after process death, or a screen that opens before the app is ready to
   * configure) stay `mounting` and continue when this runs: stages 1-3 then run before it returns,
   * whatever [bootPolicy]. With [BootPolicy.EAGER], runs stages 1-3 before returning; failures become
   * `state == Failed`, never a crash.
   *
   * A later call replaces the configuration: a runtime that booted or failed is destroyed and boots
   * again from the new [bundle], and hosts that were mounting or live remount from their descriptors
   * (delivery map, section 9, "Recarga completa").
   *
   * Also makes the development client's Reload replace this runtime (`HybridApplication.reloadHandler`).
   * Called from a listener callback, it runs on the next main-looper turn.
   *
   * In a development build of the library (Debug source builds and the dev variant of the packaged
   * artifact) an app that reaches its dev server (the URL `nuib package --variant dev` recorded, or a pairing file)
   * boots from that server's scripts instead, and [bundle] is the fallback when the server does not answer. A release build never reads
   * a pairing and never contacts a server.
   *
   * [bundle] defaults to the bytecode packaged with the library ([BundleSource.Asset]), so an app that
   * ships the packaged bundle passes none: `configure(application, bootPolicy = BootPolicy.EAGER)`.
   */
  fun configure(application: Application, bundle: BundleSource = BundleSource.Asset(), bootPolicy: BootPolicy = BootPolicy.LAZY) {
    checkMainThread()
    Commands.run { configureNow(application, bundle, bootPolicy) }
  }

  private fun configureNow(application: Application, bundle: BundleSource, bootPolicy: BootPolicy) {
    BrownfieldLog.noteContext(application)
    // Views created before any host attaches resolve the application context through NitroHost.
    NitroHost.initialize(application)
    // Modules that Nitro UI sets up from NitroActivity.onCreate, which this app does not have (ModuleSetup).
    moduleSetup?.initialize(application)
    // A paired development build applies a configuration itself once the dev server answered or not.
    if (development?.configure(application, bundle, bootPolicy) == true) return
    applyNow(application, bundle, bootPolicy)
  }

  /**
   * Applies a configuration (main thread). Development loading calls it with the dev server's scripts or with the
   * app's own bundle when the server does not answer.
   */
  internal fun applyConfiguration(application: Application, bundle: BundleSource, bootPolicy: BootPolicy) {
    checkMainThread()
    Commands.run { applyNow(application, bundle, bootPolicy) }
  }

  private fun applyNow(application: Application, bundle: BundleSource, bootPolicy: BootPolicy) {
    // A boot is never entered again from inside itself: a configuration reached from inside one waits for it.
    if (bootInProgress) {
      Commands.enqueue { applyNow(application, bundle, bootPolicy) }
      return
    }
    val replacing = this.application != null
    if (this.application !== application) {
      this.application?.unregisterComponentCallbacks(memoryPressure)
      application.registerComponentCallbacks(memoryPressure)
    }
    this.application = application
    this.bundle = bundle
    this.policy = bootPolicy
    // No NitroActivity owns this runtime, so the library answers the dev client's Reload. The
    // renderer posts the handler, so the restart runs after the JavaScript call that asked for it.
    HybridApplication.reloadHandler = reload
    val current = state
    if (replacing && (current == RuntimeState.Ready || current is RuntimeState.Failed)) {
      // A later configuration replaces the runtime: hosts that were mounting or live remount on the new one.
      BrownfieldLog.i("[brownfield] configure: replacing the configuration of a ${if (current == RuntimeState.Ready) "booted" else "failed"} runtime")
      val active = activeSessions()
      for (session in active) session.detachForRuntimeReplacement()
      tearDown()
      boot()
      for (session in active) session.openNow()
      return
    }
    // Surfaces opened before configure are waiting: boot now for them, whatever the policy.
    if (bootPolicy == BootPolicy.EAGER || waiting.isNotEmpty()) boot()
  }

  fun addListener(listener: BrownfieldRuntimeListener) {
    checkMainThread()
    listeners.addIfAbsent(listener)
  }

  fun removeListener(listener: BrownfieldRuntimeListener) {
    checkMainThread()
    listeners.remove(listener)
  }

  /**
   * Destroys the runtime and boots again with the same configuration. Hosts that were mounting
   * or live remount from their descriptors. Called from a listener callback, it runs on
   * the next main-looper turn.
   */
  fun restart() {
    checkMainThread()
    Commands.run(::restartNow)
  }

  private fun restartNow() {
    if (bundle == null) return
    // Re-entrancy guard: commands never run inside a boot, but a restart reached from inside one waits for it.
    if (bootInProgress) {
      Commands.enqueue(::restartNow)
      return
    }
    val active = activeSessions()
    for (session in active) session.detachForRuntimeReplacement()
    tearDown()
    boot()
    for (session in active) session.openNow()
  }

  /**
   * Asks Hermes to collect garbage (`JSRuntime.handleMemoryPressure`). The library calls it itself when the system
   * reports memory pressure ([MemoryPressureCallbacks]); call it to collect at a moment of your own.
   */
  fun handleMemoryPressure() {
    checkMainThread()
    jsRuntime?.handleMemoryPressure()
  }

  // Used by hosts

  /**
   * Runs stages 1-3 if needed. Returns the stage timings as seen by [session] and the boot failure,
   * if any, or null when a boot is already running: then [session] stays `mounting` and gets
   * [SurfaceSession.runtimeBooted] when that boot ends.
   */
  internal fun ensureReady(session: SurfaceSession): Pair<List<StageTiming>, SurfaceFailure?>? {
    if (!isConfigured) {
      // Opening before configure is legal: wait, and boot as soon as configure runs.
      if (session !in waiting) {
        waiting.add(session)
        BrownfieldLog.w("[brownfield] surface ${session.descriptor.id} (${session.descriptor.name}) is waiting for BrownfieldRuntime.configure")
      }
      return null
    }
    return when (val current = state) {
      RuntimeState.Ready -> alreadyDone to null
      is RuntimeState.Failed -> (lastBootReport?.stages ?: notReached) to current.failure
      is RuntimeState.Booting -> {
        if (session !in waiting) waiting.add(session)
        null
      }
      RuntimeState.NotStarted -> {
        val report = boot()
        val failed = state as? RuntimeState.Failed
        report.stages to failed?.failure
      }
    }
  }

  /** Forgets a failed runtime so the next open boots a new one (for boot causes). */
  internal fun discardFailedRuntime() {
    if (state is RuntimeState.Failed) tearDown()
  }

  /**
   * Records [session] as the holder of its descriptor id. Refuses (returns false) when another
   * session holds the id and is open: any state other than `described` or `closed`.
   */
  internal fun register(session: SurfaceSession): Boolean {
    sessions.entries.removeAll { it.value.get() == null }
    val holder = sessions[session.descriptor.id]?.get()
    if (holder != null && holder !== session && holder.state != SurfaceState.Described && holder.state != SurfaceState.Closed) return false
    sessions[session.descriptor.id] = WeakReference(session)
    return true
  }

  /** Removes [session]'s registration, and only its own: a duplicate host that closes leaves the holder alone. */
  internal fun unregister(session: SurfaceSession) {
    if (sessions[session.descriptor.id]?.get() === session) sessions.remove(session.descriptor.id)
    waiting.remove(session)
  }

  // Called by HybridSurfaceRegistry (JavaScript)

  internal fun install(handlers: SurfaceHandlers) {
    this.handlers = handlers
  }

  internal fun reportReady(surfaceId: String) {
    Commands.transition { sessions[surfaceId]?.get()?.jsReportedReady() }
  }

  internal fun reportFailed(surfaceId: String, cause: SurfaceFailureReason, message: String) {
    Commands.transition { sessions[surfaceId]?.get()?.jsReportedFailure(cause, message) }
  }

  // Boot

  private fun activeSessions(): List<SurfaceSession> =
    sessions.values.mapNotNull { it.get() }.filter { it.state == SurfaceState.Mounting || it.state == SurfaceState.Live }

  /** Drops the handlers, then closes the runtime, like `NitroSession.close()`. */
  private fun tearDown(resetState: Boolean = true) {
    handlers = null
    val runtime = jsRuntime
    jsRuntime = null
    if (runtime != null) {
      runtime.setActive(false)
      NitroHost.clearAnyHostAttachments()
      runtime.close()
    }
    if (resetState) state = RuntimeState.NotStarted
  }

  private fun boot(): BootReport {
    check(!bootInProgress) { "BrownfieldRuntime.boot re-entered" }
    bootInProgress = true
    try {
      return Commands.transition(::bootNow)
    } finally {
      bootInProgress = false
    }
  }

  private fun bootNow(): BootReport {
    val stages = mutableListOf<StageTiming>()

    fun record(stage: BootStage, outcome: StageOutcome) {
      stages.add(StageTiming(stage, outcome))
      when (outcome) {
        is StageOutcome.Ran -> BrownfieldLog.i("[brownfield] stage=${stage.serialized} ms=${format(outcome.durationMs)}")
        is StageOutcome.Failed -> BrownfieldLog.i("[brownfield] stage=${stage.serialized} ms=${format(outcome.durationMs)} failed")
        else -> BrownfieldLog.i("[brownfield] stage=${stage.serialized} $outcome")
      }
    }

    fun finish(failure: SurfaceFailure?): BootReport {
      val reached = stages.map { it.stage }.toSet()
      for (stage in bootStages) if (stage !in reached) stages.add(StageTiming(stage, StageOutcome.NotReached))
      val applied = if (policy == BootPolicy.IDLE) BootPolicy.LAZY else policy
      val report = BootReport(policy, applied, stages.toList())
      lastBootReport = report
      if (failure != null) {
        BrownfieldLog.w("[brownfield] boot failed: $failure")
        // A failed runtime can never succeed later: release it now; retry creates a new one.
        tearDown(resetState = false)
        state = RuntimeState.Failed(failure)
      } else {
        state = RuntimeState.Ready
      }
      for (listener in listeners) listener.onBootFinished(report)
      val resumed = waiting.toList()
      waiting.clear()
      for (session in resumed) session.runtimeBooted(report.stages, failure)
      return report
    }

    fun failure(error: Throwable, stage: BootStage): SurfaceFailure {
      val message = error.message ?: error.toString()
      BrownfieldLog.w("[brownfield] ${stage.serialized} threw ${error.javaClass.name}")
      val cause = if (message.contains(FINGERPRINT_MESSAGE)) SurfaceFailureReason.FingerprintMismatch else SurfaceFailureReason.EvaluationError
      return SurfaceFailure(cause, message, stage)
    }

    val app = application
    val source = bundle
    if (app == null || source == null) {
      return finish(SurfaceFailure(SurfaceFailureReason.EvaluationError, CONFIGURE_MESSAGE, BootStage.CREATE_HERMES))
    }
    handlers = null

    // Stage 1: create Hermes, install Nitro and, in release builds, evaluate the static framework.
    state = RuntimeState.Booting(BootStage.CREATE_HERMES)
    var start = now()
    val runtime =
      try {
        JSRuntime(app)
      } catch (error: Throwable) {
        record(BootStage.CREATE_HERMES, StageOutcome.Failed(since(start)))
        return finish(failure(error, BootStage.CREATE_HERMES))
      }
    record(BootStage.CREATE_HERMES, StageOutcome.Ran(since(start)))
    // Retained before evaluation: the bundle calls back into SurfaceRegistry.installHandlers while it runs.
    jsRuntime = runtime

    // Stage 2 does not exist on Android: Hermes prepares and runs the file in one call.
    record(BootStage.PREPARE_BYTECODE, StageOutcome.MergedInto(BootStage.EVALUATE))

    // Stage 3: make sure the bundle exists (bundleMissing), then evaluate it.
    state = RuntimeState.Booting(BootStage.EVALUATE)
    start = now()
    val scripts =
      try {
        stage(app, source)
      } catch (error: FileNotFoundException) {
        record(BootStage.EVALUATE, StageOutcome.Failed(since(start)))
        return finish(SurfaceFailure(SurfaceFailureReason.BundleMissing, error.message ?: "No JavaScript bundle", BootStage.EVALUATE))
      } catch (error: java.io.IOException) {
        // Copying to the private snapshot failed (for example a full disk).
        record(BootStage.EVALUATE, StageOutcome.Failed(since(start)))
        return finish(failure(error, BootStage.EVALUATE))
      }
    for (script in scripts) {
      try {
        runtime.evaluateFile(script.file.absolutePath, script.sourceURL)
      } catch (error: Throwable) {
        record(BootStage.EVALUATE, StageOutcome.Failed(since(start)))
        return finish(failure(error, BootStage.EVALUATE))
      }
    }
    record(BootStage.EVALUATE, StageOutcome.Ran(since(start)))
    return finish(null)
  }

  /**
   * Resolves the files to evaluate and copies each one to a private snapshot that only this runtime
   * reads. The runtime maps the file it evaluates (`MAP_PRIVATE`) and Hermes reads bytecode from that
   * mapping lazily, so a bundle the app rewrites in place would change the code of the live runtime
   * A snapshot is replaced by rename, never rewritten, so an older runtime keeps its own bytes.
   * @throws FileNotFoundException when a file or asset is missing.
   */
  private fun stage(app: Application, source: BundleSource): List<BundleSource.Script> =
    when (source) {
      is BundleSource.Asset -> {
        val input =
          try {
            app.assets.open(source.path)
          } catch (error: FileNotFoundException) {
            throw FileNotFoundException("No JavaScript bundle in the APK assets at ${source.path}")
          }
        listOf(BundleSource.Script(snapshot(app, 0, source.path) { input.use { stream -> stream.copyTo(it) } }, source.path))
      }
      is BundleSource.File -> stageFiles(app, listOf(BundleSource.Script(source.file, source.file.absolutePath)))
      is BundleSource.Scripts -> stageFiles(app, source.scripts)
    }

  private fun stageFiles(app: Application, scripts: List<BundleSource.Script>): List<BundleSource.Script> {
    for (script in scripts) {
      if (!script.file.isFile) throw FileNotFoundException("No JavaScript bundle at ${script.file.absolutePath}")
    }
    return scripts.mapIndexed { index, script ->
      val copy =
        try {
          snapshot(app, index, script.file.name) { output -> script.file.inputStream().use { it.copyTo(output) } }
        } catch (error: FileNotFoundException) {
          throw FileNotFoundException("No JavaScript bundle at ${script.file.absolutePath}")
        }
      BundleSource.Script(copy, script.sourceURL)
    }
  }

  /** Writes a new file through [write] and renames it over `filesDir/nitro-ui-brownfield/runtime/<index>-<name>`. */
  private fun snapshot(app: Application, index: Int, name: String, write: (java.io.OutputStream) -> Unit): java.io.File {
    val directory = app.filesDir.resolve("nitro-ui-brownfield").resolve("runtime").also { it.mkdirs() }
    val target = directory.resolve("$index-${name.substringAfterLast('/')}")
    val temporary = java.io.File.createTempFile("staging", ".tmp", directory)
    try {
      temporary.outputStream().use(write)
      if (!temporary.renameTo(target)) throw java.io.IOException("Could not replace ${target.absolutePath}")
    } finally {
      temporary.delete()
    }
    return target
  }

  internal fun now(): Long = SystemClock.elapsedRealtimeNanos()

  internal fun since(start: Long): Double = (SystemClock.elapsedRealtimeNanos() - start) / 1_000_000.0

  internal fun format(ms: Double): String = String.format(java.util.Locale.US, "%.3f", ms)

  internal fun checkMainThread() {
    check(Looper.myLooper() === Looper.getMainLooper()) { "Use BrownfieldRuntime and surface hosts on the main thread." }
  }

  internal const val CONFIGURE_MESSAGE = "BrownfieldRuntime.configure must be called in Application.onCreate"
}
