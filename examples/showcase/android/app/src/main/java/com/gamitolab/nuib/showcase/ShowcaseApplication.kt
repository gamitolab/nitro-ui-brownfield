package com.gamitolab.nuib.showcase

import android.app.Application
import com.gamitolab.nuib.showcase.interplay.DevLoopStore
import com.gamitolab.showcaseui.ShowcaseUI
import nitroui.brownfield.BootPolicy
import nitroui.brownfield.BrownfieldRuntime

/** Starts the runtime once. Lazy: Nitro UI boots when the first surface opens (Home's TrailCard). */
class ShowcaseApplication : Application() {
  override fun onCreate() {
    super.onCreate()
    ShowcaseUI.start(this, BootPolicy.LAZY)
    // The developer loop screen shows when the last boot finished: listen from the start, before the first boot.
    DevLoopStore.install()
  }

  /**
   * Closed surfaces stay in memory until the JavaScript engine collects: ask it to when the system runs low. The
   * library does this itself after 0.1.1. This app builds on the published 0.1.1, so it still forwards the call.
   */
  override fun onTrimMemory(level: Int) {
    super.onTrimMemory(level)
    if (level >= TRIM_MEMORY_RUNNING_LOW) BrownfieldRuntime.handleMemoryPressure()
  }
}
