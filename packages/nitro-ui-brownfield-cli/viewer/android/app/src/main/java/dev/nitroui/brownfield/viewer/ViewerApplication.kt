package dev.nitroui.brownfield.viewer

import android.app.Application
import dev.nitroui.brownfield.viewer.artifact.Artifact
import nitroui.brownfield.BootPolicy
import nitroui.brownfield.BrownfieldRuntime

/**
 * The viewer: a minimal native app that only serves to work on the project's surfaces without the real app.
 * It links the project's artifact (dev variant) and uses only its public API, like any app that embeds it, so it is
 * also an integration test of that API. A paired viewer loads the dev server's scripts (Fast Refresh, reload, the
 * development indicator and menu come from the library); unpaired it starts from the artifact's embedded content.
 */
class ViewerApplication : Application() {
  override fun onCreate() {
    super.onCreate()
    // Added before the first boot, so the boot report of every stage reaches the timings screen.
    BrownfieldRuntime.addListener(TimingsStore)
    // Eager: the runtime boots at launch, so the four boot stages are measured before the first surface opens.
    Artifact.start(this, BootPolicy.EAGER)
  }

  override fun onTrimMemory(level: Int) {
    super.onTrimMemory(level)
    if (level >= TRIM_MEMORY_RUNNING_LOW) BrownfieldRuntime.handleMemoryPressure()
  }
}
