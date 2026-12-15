package nitroui.brownfield

import android.content.Context
import android.view.View

// Surface states, failures and boot timings.

/**
 * Why a surface or the runtime failed. Hand-written; the Nitro-generated
 * `com.margelo.nitro.brownfield.SurfaceFailureCause` is mapped to it and never appears in a
 * public signature. Mirrors iOS `SurfaceFailureReason`.
 */
sealed interface SurfaceFailureReason {
  data object BundleMissing : SurfaceFailureReason

  data object FingerprintMismatch : SurfaceFailureReason

  data object EvaluationError : SurfaceFailureReason

  data object SurfaceNotRegistered : SurfaceFailureReason

  data object RenderException : SurfaceFailureReason

  /**
   * Another host already has the descriptor [id] open (any state other than `described` or
   * `closed`). The other host is not affected; this one can [SurfaceHost.retry] once the other
   * host closed (a closed id is never reused).
   */
  data class DuplicateSurfaceId(val id: String) : SurfaceFailureReason

  /** Serialized form used by the Nitro spec and the logs, e.g. `bundle-missing`. */
  val serialized: String
    get() =
      when (this) {
        BundleMissing -> "bundle-missing"
        FingerprintMismatch -> "fingerprint-mismatch"
        EvaluationError -> "evaluation-error"
        SurfaceNotRegistered -> "surface-not-registered"
        RenderException -> "render-exception"
        is DuplicateSurfaceId -> "duplicate-surface-id"
      }

  /** A failure of runtime stages 1-3: retrying it creates a new runtime. */
  val isBootCause: Boolean
    get() = this == BundleMissing || this == FingerprintMismatch || this == EvaluationError
}

data class SurfaceFailure(val cause: SurfaceFailureReason, val message: String, val stage: BootStage?) {
  override fun toString(): String =
    if (stage == null) "${cause.serialized}: $message" else "${cause.serialized} at ${stage.serialized}: $message"
}

sealed interface SurfaceState {
  data object Described : SurfaceState

  data object Mounting : SurfaceState

  data object Live : SurfaceState

  data class Failed(val failure: SurfaceFailure) : SurfaceState

  data object Closed : SurfaceState

  /** Reserved, never entered in this version. */
  data object Suspended : SurfaceState
}

enum class BootPolicy {
  LAZY,
  /** API only in this version: behaves as [LAZY] and is reported as such. */
  IDLE,
  EAGER,
}

enum class BootStage {
  CREATE_HERMES,
  PREPARE_BYTECODE,
  EVALUATE,
  MOUNT;

  /** `createHermes`, `prepareBytecode`, `evaluate`, `mount`, as in the stage log lines. */
  val serialized: String
    get() = name.lowercase().split('_').mapIndexed { index, part -> if (index == 0) part else part.replaceFirstChar { it.uppercase() } }.joinToString("")
}

sealed interface StageOutcome {
  data class Ran(val durationMs: Double) : StageOutcome

  data object AlreadyDone : StageOutcome

  data class MergedInto(val stage: BootStage) : StageOutcome

  data class Failed(val durationMs: Double) : StageOutcome

  data object NotReached : StageOutcome
}

data class StageTiming(val stage: BootStage, val outcome: StageOutcome)

data class BootReport
// The constructor without `loadedContent` stays, for code compiled against an earlier version.
@JvmOverloads
constructor(
  val requestedPolicy: BootPolicy,
  val appliedPolicy: BootPolicy,
  val stages: List<StageTiming>,
  /** Where the JavaScript of this boot came from. */
  val loadedContent: LoadedContent = LoadedContent.Embedded,
)

data class SurfaceTimings(val surfaceId: String, val boot: List<StageTiming>, val mount: StageTiming)

sealed interface BundleSource {
  /** An asset of the APK. It is copied to `filesDir` and evaluated from there, like `NitroActivity` does. */
  data class Asset(val path: String = "main.js") : BundleSource

  /** A file on disk. It is copied to a private snapshot in `filesDir` and evaluated from there, so rewriting the file cannot change a running runtime. */
  data class File(val file: java.io.File) : BundleSource

  /**
   * Files evaluated in order, each named by its source URL in stack traces. Used for development
   * loading (the dev client and the app chunk downloaded from the dev server).
   */
  data class Scripts(val scripts: List<Script>) : BundleSource

  data class Script(val file: java.io.File, val sourceURL: String)
}

/**
 * Where the JavaScript a boot ran came from. A release build of the library only ever reports [Embedded]: it never
 * contacts a server.
 */
sealed interface LoadedContent {
  /** The bundle the app configured: the content packaged in the artifact, or the [BundleSource] it passed. */
  data object Embedded : LoadedContent

  /** The scripts of the development server at [url]. */
  data class DevelopmentServer(val url: String) : LoadedContent

  /** The bundle the app configured, because the development server at [url] did not answer. */
  data class EmbeddedAfterServerFailure(val url: String) : LoadedContent
}

sealed interface RuntimeState {
  data object NotStarted : RuntimeState

  data class Booting(val stage: BootStage) : RuntimeState

  data object Ready : RuntimeState

  data class Failed(val failure: SurfaceFailure) : RuntimeState
}

/**
 * Receives the runtime's state changes and boot reports, synchronously and in order, on the main
 * thread, from inside the runtime's own transitions.
 *
 * A command issued from these callbacks (`restart()` or `configure(…)` on [BrownfieldRuntime];
 * `retry()`, `close()` or `updateProps(…)` on a host, or placing a host so it opens) does not run
 * inside the transition: it is deferred to the next main-looper turn, in call order.
 */
interface BrownfieldRuntimeListener {
  fun onRuntimeStateChanged(state: RuntimeState) {}

  fun onBootFinished(report: BootReport) {}

  /**
   * The runtime of [generation] is about to be destroyed; JavaScript is still alive. Roots of surfaces being remounted
   * were already unmounted.
   */
  fun onRuntimeWillDestroy(generation: Long) {}

  /** A runtime of [generation] evaluated the app bundle (state became `Ready`). */
  fun onRuntimeReady(generation: Long) {}

  /** What [BrownfieldRuntime.activity] returns for [surfaceId] changed; null once no host holds that id. */
  fun onSurfaceActivityChanged(surfaceId: String, activity: SurfaceActivity?) {}
}

/**
 * Whether a surface is the one a person sees and uses right now, and when it last became so.
 *
 * A surface is active while its host is RESUMED and not hidden: a [SurfaceFragment] that is resumed and not hidden, or
 * a [SurfaceHostView] that is attached, visible and whose lifecycle owner is resumed. A surface under a dialog or an
 * overlay stays active; scrolling does not count; during a fragment transition nobody is active. Being covered is not a
 * [SurfaceState] transition: the state of a covered surface stays `Live`.
 *
 * [activatedAt] is a process-wide order taken each time the surface becomes active (0: never active). It is kept while
 * inactive. When the surface stopped only because its whole Activity paused (app to background, another Activity on
 * top, configuration change, split-screen entry), its next activation keeps the same number.
 */
data class SurfaceActivity(val isActive: Boolean, val activatedAt: Long)

// Hosts

interface SurfaceHost {
  val descriptor: SurfaceDescriptor
  val state: SurfaceState

  /** Optional fallback shown while failed. Null leaves the container empty. */
  var fallbackViewFactory: ((Context, SurfaceFailure) -> View)?

  /**
   * A failed surface keeps the props for its next [retry]; a closed one ignores them. Invalid
   * props throw at once; storing and sending them is deferred to the next main-looper turn when
   * called from a listener callback.
   * @throws IllegalArgumentException on invalid props; the state does not change.
   */
  fun updateProps(props: Map<String, Any?>)

  /**
   * Mounts the same descriptor (same id, latest props) again in this host, for every failure
   * cause; a boot cause first replaces the failed runtime. Does nothing unless the surface is failed.
   * Called from a listener callback, it runs on the next main-looper turn.
   */
  fun retry()

  /** Idempotent and final: a closed host never opens again. Called from a listener callback, it runs on the next main-looper turn. */
  fun close()
}

/**
 * Receives a host's state changes and timings, synchronously and in order, on the main thread,
 * from inside the library's own transitions.
 *
 * A command issued from these callbacks (`retry()`, `close()` or `updateProps(…)` on any host,
 * placing a host so it opens, or `restart()` on [BrownfieldRuntime]) does not run inside the
 * transition: it is deferred to the next main-looper turn, in call order. So `retry()` from
 * `onSurfaceStateChanged(failed)` retries once per turn and never recurses; the host's
 * `descriptor` shows props set from a callback only after that turn.
 */
interface SurfaceHostListener {
  fun onSurfaceStateChanged(host: SurfaceHost, state: SurfaceState)

  fun onSurfaceTimings(host: SurfaceHost, timings: SurfaceTimings) {}
}
