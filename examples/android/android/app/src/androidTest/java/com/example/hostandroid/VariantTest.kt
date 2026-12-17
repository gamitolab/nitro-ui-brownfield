package com.example.hostandroid

import android.app.Application
import android.util.Log
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import java.util.regex.Pattern
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import nitroui.brownfield.BootPolicy
import nitroui.brownfield.BrownfieldRuntime
import nitroui.brownfield.BundleSource
import nitroui.brownfield.LoadedContent
import nitroui.brownfield.RuntimeState
import nitroui.brownfield.SurfaceState

/**
 * The example app with each variant of the packaged artifact. The app's source has no development code: which variant
 * it embeds depends only on the AAR it resolves (`nuib dev android`, or `nuib link --dev`, points it at the dev one),
 * and the AAR says which in the asset `nitro-ui-brownfield/variant`.
 *
 * - Release AAR (the default): a pairing is ignored and no server is contacted (`releaseArtifactIgnoresAPairing`).
 * - Dev AAR: it records the dev server URL in the asset `nitro-ui-brownfield/dev-server` and tries it when nothing is
 *   paired; a pairing of `off` means no server. The test with a server up needs the instrumentation argument
 *   `devServer=<url>` and a running `nuib dev` reachable from the device (`adb reverse tcp:<port> tcp:<port>`).
 *
 * Every test configures the runtime again with the content packaged in the AAR (`BundleSource.Asset()`, what
 * `HostUI.start` uses) after writing the pairing, then opens the embedded block screen.
 */
@RunWith(AndroidJUnit4::class)
class VariantTest {
  private val application = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as Application
  private val pairing = application.filesDir.resolve("dev-server")
  private val arguments = InstrumentationRegistry.getArguments()

  @Before
  fun healthyRuntime() = Host.ensureHealthyRuntime()

  @After
  fun unpair() {
    // `off`, not a missing file: with no pairing the dev AAR tries the server it recorded.
    pairing.writeText("off\n")
    configure(BootPolicy.LAZY)
    Host.device.wait(Until.gone(By.desc(INDICATOR)), 5_000)
  }

  @Test
  fun releaseArtifactIgnoresAPairing() {
    assumeVariant("release")
    // With devServer (a request-logging listener on the computer), any request would show there; the run proves none.
    pairing.writeText("${arguments.getString("devServer") ?: "http://127.0.0.1:1"}\n")
    assertEquals("release: the packaged content at once, the pairing is not read", RuntimeState.Ready, configure(BootPolicy.EAGER))
    openBlockAndWaitLive()
    assertFalse(Host.device.hasObject(By.desc(NOTICE)))
    assertFalse(Host.device.hasObject(By.desc(INDICATOR)))
    assertEquals("release: the runtime says its content is the packaged one", LoadedContent.Embedded, loadedContent())
  }

  @Test
  fun notPairedStartsFromThePackagedContentAtOnce() {
    assumeVariant("dev")
    pairing.writeText("off\n")
    assertEquals("paired off: booted before configure returned, without waiting for a server", RuntimeState.Ready, configure(BootPolicy.EAGER))
    openBlockAndWaitLive()
    assertFalse("no indicator when not paired", Host.device.hasObject(By.desc(INDICATOR)))
    assertFalse("no notice when not paired", Host.device.hasObject(By.desc(NOTICE)))
    assertEquals("no server was tried: the packaged content, with no server named", LoadedContent.Embedded, loadedContent())
  }

  @Test
  fun notPairedTriesTheRecordedServer() {
    assumeVariant("dev")
    val recorded = application.assets.open("nitro-ui-brownfield/dev-server").bufferedReader().use { it.readText().trim() }
    assertTrue("the dev AAR records http://localhost:<port>, got $recorded", Regex("http://localhost:\\d+").matches(recorded))
    pairing.delete()
    configure(BootPolicy.LAZY)
    openBlockAndWaitLive()
    // Without `adb reverse` for that port nothing answers and the notice names the recorded server; with one and a
    // running server, the indicator does. Either way the recorded URL was tried. The selector waits for the final
    // text, so a "connecting" label is not read as the result.
    val server = Regex.escape(hostAndPort(recorded))
    val shown = Host.device.wait(
      Until.findObject(By.text(Pattern.compile("(The dev server $server did not answer: .+|React dev · connected to $server)"))),
      10_000,
    )
    assertNotNull("the notice or the indicator names the recorded server $recorded", shown)
    Log.i(TAG, "not paired: ${shown.text}")
  }

  @Test
  fun pairedWithServerDownShowsNoticeWithCauseAndThePackagedContent() {
    assumeVariant("dev")
    pairing.writeText("http://127.0.0.1:1\n")
    configure(BootPolicy.LAZY)
    // Opened while the library asks the server: the host waits, then mounts the packaged content. Never a blank screen.
    openBlockAndWaitLive()
    val notice = Host.device.wait(Until.findObject(By.text(Pattern.compile("The dev server 127\\.0\\.0\\.1:1 did not answer: .+\\. Showing the app's embedded content\\."))), 10_000)
    assertNotNull("the notice names the server and the cause", notice)
    // What the notice tells the user, the runtime tells the app.
    assertEquals(LoadedContent.EmbeddedAfterServerFailure("http://127.0.0.1:1"), loadedContent())
    assertFalse("no indicator when the server did not answer", Host.device.hasObject(By.desc(INDICATOR)))
    // Retry asks again; the server is still down, so the notice comes back.
    Host.device.findObject(By.desc(RETRY)).click()
    assertNotNull(Host.device.wait(Until.findObject(By.desc(NOTICE)), 10_000))
    Host.device.findObject(By.desc(DISMISS)).click()
    assertTrue("Dismiss hides the notice", Host.device.wait(Until.gone(By.desc(NOTICE)), 5_000))
    Host.waitText("Block: live")
  }

  @Test
  fun pairedWithServerUpLoadsTheServersScriptsAndShowsTheIndicator() {
    assumeVariant("dev")
    val server = devServer()
    val started = System.currentTimeMillis()
    pairing.writeText("$server\n")
    configure(BootPolicy.LAZY)
    val connected = "React dev · connected to ${hostAndPort(server)}"
    // Waits for the connected text itself: the indicator first says "connecting to …". The first download can take
    // longer than the block's usual timeout, so this comes before the block.
    ActivityScenario.launch(MainActivity::class.java).use {
      assertNotNull("the indicator says it is connected and to what", Host.device.wait(Until.findObject(By.desc(INDICATOR).text(connected)), 30_000))
    }
    openBlockAndWaitLive()
    // The runtime evaluated the server's two scripts (client.js, app.js), not the packaged bundle.
    val snapshot = application.filesDir.resolve("nitro-ui-brownfield/runtime/1-app.js")
    assertTrue("the runtime evaluated app.js from the server", snapshot.isFile && snapshot.lastModified() >= started - 2_000)
    assertEquals(LoadedContent.DevelopmentServer(server), loadedContent())
    // The indicator opens NitroUIDev's developer menu.
    val indicator = Host.device.wait(Until.findObject(By.desc(INDICATOR).text(connected)), 10_000)
    assertNotNull("the indicator is shown over the block's screen too", indicator)
    indicator.click()
    Host.waitText("Press M in the terminal to toggle this menu.")
    Host.device.pressBack()
  }

  /** Where the runtime says the JavaScript of its last boot came from, also in the boot report. */
  private fun loadedContent(): LoadedContent? =
    Host.onMainValue {
      assertEquals(BrownfieldRuntime.loadedContent, BrownfieldRuntime.lastBootReport?.loadedContent)
      BrownfieldRuntime.loadedContent
    }

  /** Configures the runtime with the content packaged in the AAR and returns its state right after. */
  private fun configure(policy: BootPolicy): RuntimeState = Host.onMainValue {
    BrownfieldRuntime.configure(application, BundleSource.Asset(), policy)
    BrownfieldRuntime.state
  }

  /** Opens the embedded block screen and waits for the block to be live with its first props. */
  private fun openBlockAndWaitLive() {
    val scenario = ActivityScenario.launch(EmbeddedBlockActivity::class.java)
    scenarios.add(scenario)
    Host.waitText("Native count: 0")
    Host.waitText("Block: live")
    scenario.onActivity { assertEquals(SurfaceState.Live, it.block.state) }
  }

  private val scenarios = mutableListOf<ActivityScenario<EmbeddedBlockActivity>>()

  @After
  fun closeScenarios() = scenarios.forEach { it.close() }

  /** The variant of the AAR this build embeds, from the asset every packaged AAR carries. */
  private fun variant(): String = application.assets.open("nitro-ui-brownfield/variant").bufferedReader().use { it.readText().trim() }

  private fun assumeVariant(expected: String) {
    val actual = variant()
    Log.i(TAG, "the app embeds the $actual variant")
    assumeTrue("needs the $expected variant of the artifact; this build embeds $actual", actual == expected)
  }

  private fun devServer(): String {
    val server = arguments.getString("devServer")
    assumeTrue("needs the instrumentation argument devServer=<url> and a running dev server", server != null)
    return server!!.trimEnd('/')
  }

  private fun hostAndPort(server: String) = server.substringAfter("://").substringBefore('/')

  companion object {
    const val TAG = "VariantTest"
    const val INDICATOR = "nuib.dev.indicator"
    const val NOTICE = "nuib.dev.notice"
    const val RETRY = "nuib.dev.retry"
    const val DISMISS = "nuib.dev.dismiss"
  }
}
