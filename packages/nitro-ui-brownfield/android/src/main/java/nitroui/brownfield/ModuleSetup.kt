package nitroui.brownfield

import android.app.Application
import android.util.Log
import androidx.annotation.RestrictTo

/**
 * Setup of the project's Nitro modules that Nitro UI runs from `NitroActivity.onCreate`: a module names a
 * `NitroActivityInitializer` in its package.json, and Nitro UI calls it for each new `NitroActivity`. An app that
 * embeds surfaces has no `NitroActivity`, so those initializers never run there, and a module such as nitro-links
 * (`Linking.openURL`) would fail with "lateinit property context has not been initialized".
 *
 * The library's Gradle build generates the implementation from the modules of the project (`module-setup.gradle`),
 * in a packaged artifact and in a build that compiles the library from source: one call per module it knows, each
 * taking the application and keeping nothing else, so no Activity is held and the setup holds before any Activity
 * exists, across Activity re-creation and with several host Activities. The implementation is generated for every
 * project, with an empty body when no module needs it. Kotlin `internal` is public in bytecode, so it is also
 * restricted for Java callers.
 */
@RestrictTo(RestrictTo.Scope.LIBRARY)
internal interface ModuleSetup {
  /** Called by every [BrownfieldRuntime.configure], before JavaScript starts. Safe to call again. */
  fun initialize(application: Application)

  companion object {
    /** The class the library's Gradle build generates; kept by the consumer rules. */
    const val IMPLEMENTATION = "nitroui.brownfield.generated.GeneratedModuleSetup"

    /**
     * Every build generates the class, so a missing one is a broken build. The app still starts, and a module that
     * needed the setup fails at its first call, so the cause is logged here, where it is known.
     */
    fun find(): ModuleSetup? =
      try {
        Class.forName(IMPLEMENTATION).getField("INSTANCE").get(null) as ModuleSetup
      } catch (_: ClassNotFoundException) {
        // Not through BrownfieldLog, which is silent in release builds: a minified release is where this happens.
        Log.w(
          BrownfieldLog.TAG,
          "[brownfield] $IMPLEMENTATION is missing, so Nitro modules that set themselves up from NitroActivity " +
            "(nitro-links, nitro-mmkv) are not set up and fail at their first call. The build generates this class: " +
            "build again from clean, and in a minified build check that the library's keep rules are applied.",
        )
        null
      }
  }
}
