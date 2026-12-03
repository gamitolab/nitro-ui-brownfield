package nitroui.brownfield.development

import com.margelo.nitro.dev.HybridDevLoadingView
import com.margelo.nitro.dev.HybridDevToast
import com.margelo.nitro.renderer.NitroHost
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * In a brownfield app the dev client stays connected while no surface is on screen, so no Nitro UI host is
 * attached to an Activity. The dev client's calls that only draw over the app (the refresh and reload animations, the
 * "disconnected" pill) must then do nothing, not throw: a throw from `showReload` stopped the client before it
 * reloaded, and the app dropped off the dev server. These are the entry points the dev client calls (Nitro's static
 * methods), with nothing attached. Command in src/test/README.md.
 */
class NoSurfaceOnScreenTest {
  @Test fun nothingIsAttachedInTheseTests() = assertNull(NitroHost.current)

  @Test fun anUpdateWithNoSurfaceIsNotAnError() {
    HybridDevLoadingView.showRefresh()
    HybridDevLoadingView.hide()
  }

  @Test fun aReloadWithNoSurfaceIsNotAnError() {
    HybridDevLoadingView.showReload()
    HybridDevLoadingView.hide()
  }

  @Test fun theDisconnectedPillWaitsForAHostInsteadOfThrowing() {
    HybridDevToast.show("Bundler disconnected", "wifi.slash", null)
    HybridDevToast.hide()
  }
}
