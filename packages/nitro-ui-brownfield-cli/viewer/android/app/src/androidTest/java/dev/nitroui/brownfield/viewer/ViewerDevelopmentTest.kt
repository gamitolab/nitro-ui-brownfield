package dev.nitroui.brownfield.viewer

import android.app.Application
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import dev.nitroui.brownfield.viewer.Viewer.activity
import dev.nitroui.brownfield.viewer.Viewer.click
import dev.nitroui.brownfield.viewer.Viewer.text
import dev.nitroui.brownfield.viewer.Viewer.type
import dev.nitroui.brownfield.viewer.Viewer.waitReact
import dev.nitroui.brownfield.viewer.artifact.Artifact
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import nitroui.brownfield.BootPolicy

/**
 * Feature f: the development indicator, Fast Refresh and a full reload inside the viewer, through the library's
 * development loading (the viewer links the dev AAR). Each test pairs the viewer the way `nuib dev` does (the file
 * `files/dev-server`) and starts the artifact again, which reads the pairing again.
 *
 * Needs the instrumentation arguments `devServer=http://localhost:<port>` (with `adb reverse` and the project's dev
 * server running) and `sourceEdits=true` with a helper running on the computer (not part of this repository),
 * which applies the edits these tests ask for in logcat (`NitroUIBrownfieldEdit: apply <name>`) and restores the files.
 */
@RunWith(AndroidJUnit4::class)
class ViewerDevelopmentTest {
  private val application = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as Application
  private val pairing = application.filesDir.resolve("dev-server")
  private val arguments = InstrumentationRegistry.getArguments()

  @Before
  fun pair() {
    val server = arguments.getString("devServer")
    assumeTrue("needs the instrumentation argument devServer=<url> and a running dev server", server != null)
    assumeTrue("needs sourceEdits=true and dev-source-edits.py on the computer", arguments.getString("sourceEdits") == "true")
    pairing.writeText("${server!!.trimEnd('/')}\n")
    Viewer.onMain { Artifact.start(application, BootPolicy.EAGER) }
  }

  /** The indicator is drawn over the Activity in front, so it is checked once a screen is open. */
  private fun awaitIndicator() {
    assertNotNull(
      "the indicator shows the paired server",
      Viewer.device.wait(Until.findObject(By.desc(INDICATOR).textStartsWith("React dev · connected to localhost:")), 30_000),
    )
  }

  @After
  fun unpair() {
    if (arguments.getString("sourceEdits") == "true") Log.i(EDIT_TAG, "revert")
    pairing.delete()
    Viewer.onMain { Artifact.start(application, BootPolicy.EAGER) }
    Viewer.device.wait(Until.gone(By.desc(INDICATOR)), 10_000)
  }

  @Test
  fun fastRefreshShowsTheEditAndKeepsTheAppliedPropsAndTheHost() {
    Viewer.openSurface("Cart").use { scenario ->
      val screen = activity(scenario)
      awaitIndicator()
      type(screen, "field.label", "Viewer")
      click(screen, "viewer.apply")
      waitReact("Surface Viewer")
      // A host opened while the paired runtime was still downloading remounts once on the dev scripts: take the
      // baseline once the hosts are stable, then the edit must add no mount.
      val baseline = stableHosts(screen)
      val ids = text(screen, "viewer.hosts.ids")
      Log.i(EDIT_TAG, "apply cart-label")
      waitReact("Surface Viewer (refreshed)", 30_000)
      assertEquals("the same host", ids, text(screen, "viewer.hosts.ids"))
      assertEquals("no new mount", baseline, text(screen, "viewer.hosts"))
      assertEquals("""{"label":"Viewer"}""", text(screen, "viewer.props.json"))
      assertNotNull(Viewer.device.findObject(By.desc(INDICATOR)))
    }
  }

  /** The hosts line once it has not changed for two seconds. */
  private fun stableHosts(screen: SurfaceActivity): String {
    var last = text(screen, "viewer.hosts")
    var since = System.currentTimeMillis()
    val deadline = since + 20_000
    while (System.currentTimeMillis() < deadline) {
      Thread.sleep(200)
      val now = text(screen, "viewer.hosts")
      if (now != last) {
        last = now
        since = System.currentTimeMillis()
      } else if (System.currentTimeMillis() - since >= 2_000) {
        return now
      }
    }
    return last
  }

  @Test
  fun aFullReloadRunsTheEditedCodeWithTheAppliedProps() {
    Viewer.openSurface("Cart").use { scenario ->
      val screen = activity(scenario)
      awaitIndicator()
      type(screen, "field.label", "Viewer")
      click(screen, "viewer.apply")
      waitReact("Surface Viewer")
      // An edit outside any component: the dev client reloads, the library downloads again and restarts.
      Log.i(EDIT_TAG, "apply registration")
      waitReact("Surface Viewer*", 30_000)
      assertEquals("""{"label":"Viewer"}""", text(screen, "viewer.props.json"))
      assertNotNull("still connected", Viewer.device.findObject(By.desc(INDICATOR)))
    }
  }

  companion object {
    const val EDIT_TAG = "NitroUIBrownfieldEdit"
    const val INDICATOR = "nuib.dev.indicator"
  }
}
