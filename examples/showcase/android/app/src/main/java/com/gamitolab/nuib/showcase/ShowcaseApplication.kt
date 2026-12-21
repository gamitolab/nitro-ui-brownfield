package com.gamitolab.nuib.showcase

import android.app.Application
import com.gamitolab.nuib.showcase.interplay.DevLoopStore
import com.gamitolab.showcaseui.ShowcaseUI
import nitroui.brownfield.BootPolicy

/** Starts the runtime once. Lazy: Nitro UI boots when the first surface opens (Home's TrailCard). */
class ShowcaseApplication : Application() {
  override fun onCreate() {
    super.onCreate()
    ShowcaseUI.start(this, BootPolicy.LAZY)
    // The developer loop screen shows when the last boot finished: listen from the start, before the first boot.
    DevLoopStore.install()
  }
}
