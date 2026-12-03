package nitroui.brownfield

import android.app.Application
import androidx.annotation.RestrictTo

/**
 * Development loading (delivery map, section 9). The implementation lives in `src/development` and compiles only
 * into Debug source builds and the dev variant of the packaged artifact, because it uses nitro-ui-dev, which only
 * those builds contain. A release build has no implementation: [find] returns null and the runtime never reads a
 * pairing nor contacts a server. Kotlin `internal` is public in bytecode, so it is also restricted for Java callers.
 */
@RestrictTo(RestrictTo.Scope.LIBRARY)
internal interface Development {
  /**
   * Called by every [BrownfieldRuntime.configure]. Returns false when there is no dev server to try (no pairing and
   * no URL recorded in the dev AAR): the runtime applies [bundle] at once (no network, no wait). Returns true when
   * there is: development loading probes the server for at most 2 s, downloads its scripts and calls
   * [BrownfieldRuntime.applyConfiguration] with them, or with [bundle] if the server does not answer.
   */
  fun configure(application: Application, bundle: BundleSource, bootPolicy: BootPolicy): Boolean

  /** The dev client's Reload. Returns false when not paired: the runtime restarts with what it has. */
  fun reload(): Boolean

  companion object {
    /** The class `src/development` provides; kept by the consumer rules. */
    const val IMPLEMENTATION = "nitroui.brownfield.development.DevelopmentLoader"

    fun find(): Development? =
      try {
        Class.forName(IMPLEMENTATION).getField("INSTANCE").get(null) as Development
      } catch (_: ClassNotFoundException) {
        null
      }
  }
}
