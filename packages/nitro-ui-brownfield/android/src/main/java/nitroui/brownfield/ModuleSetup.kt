package nitroui.brownfield

import android.app.Application
import androidx.annotation.RestrictTo

/**
 * Setup of the project's Nitro modules that Nitro UI runs from `NitroActivity.onCreate`: a module names a
 * `NitroActivityInitializer` in its package.json, and Nitro UI calls it for each new `NitroActivity`. An app that
 * embeds surfaces has no `NitroActivity`, so those initializers never run there, and a module such as nitro-links
 * (`Linking.openURL`) would fail with "lateinit property context has not been initialized".
 *
 * `nuib package` generates the implementation from the modules of the project: one call per module it knows, each
 * taking the application and keeping nothing else, so no Activity is held and the setup holds before any Activity
 * exists, across Activity re-creation and with several host Activities. A source build has no generated
 * implementation: [find] returns null and nothing is set up. Kotlin `internal` is public in bytecode, so it is also
 * restricted for Java callers.
 */
@RestrictTo(RestrictTo.Scope.LIBRARY)
internal interface ModuleSetup {
  /** Called by every [BrownfieldRuntime.configure], before JavaScript starts. Safe to call again. */
  fun initialize(application: Application)

  companion object {
    /** The class `nuib package` generates; kept by the consumer rules. */
    const val IMPLEMENTATION = "nitroui.brownfield.generated.GeneratedModuleSetup"

    fun find(): ModuleSetup? =
      try {
        Class.forName(IMPLEMENTATION).getField("INSTANCE").get(null) as ModuleSetup
      } catch (_: ClassNotFoundException) {
        null
      }
  }
}
