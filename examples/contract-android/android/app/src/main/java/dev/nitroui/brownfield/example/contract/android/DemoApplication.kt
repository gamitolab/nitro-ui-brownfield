package dev.nitroui.brownfield.example.contract.android

import android.app.Application
import nitroui.brownfield.BootPolicy
import nitroui.brownfield.BrownfieldRuntime

class DemoApplication : Application() {
  override fun onCreate() {
    super.onCreate()
    // Scenario `first-entry-promise`: the process's first entry into the contract library, a Promise call from a
    // background thread, made before anything else enters it.
    FirstEntryProbe.start()
    // The host's providers first: they do not depend on the JavaScript runtime and survive its restarts.
    HostContracts.provideAll()
    // Eager boot, so the bundle's module-level providers exist before any React screen opens (the module-level fallback). The
    // library's default bundle is the one the build packages; a Debug build paired with a dev server loads its scripts.
    BrownfieldRuntime.configure(this, bootPolicy = BootPolicy.EAGER)
  }
}
