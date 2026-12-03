package dev.nitroui.brownfield.viewer

import android.view.ViewGroup
import android.widget.ListView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import dev.nitroui.brownfield.viewer.Viewer.activity
import dev.nitroui.brownfield.viewer.Viewer.awaitText
import dev.nitroui.brownfield.viewer.Viewer.awaitTrue
import dev.nitroui.brownfield.viewer.Viewer.check
import dev.nitroui.brownfield.viewer.Viewer.click
import dev.nitroui.brownfield.viewer.Viewer.text
import dev.nitroui.brownfield.viewer.Viewer.type
import dev.nitroui.brownfield.viewer.Viewer.view
import dev.nitroui.brownfield.viewer.Viewer.waitReact
import dev.nitroui.brownfield.viewer.artifact.Artifact
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The viewer's features a–e on a project's artifact: the list, the form for every admitted
 * type and its validation, Apply without a remount, the three frames, presets and the timings. Mirrors the iOS
 * viewer's `ViewerUITests`.
 */
@RunWith(AndroidJUnit4::class)
class ViewerTest {
  @After
  fun clearTestData() {
    ViewerData.override = null
  }

  @Test
  fun listsEverySurfaceOfTheCatalogue() {
    ActivityScenario.launch(SurfaceListActivity::class.java).use { scenario ->
      val list = activity(scenario)
      assertEquals(listOf("Cart", "Counter", "Crasher", "KeyboardProbe", "Profile", "Wizard"), Artifact.catalogue.sorted())
      for (name in Artifact.catalogue) view(list, "surface.$name")
      assertEquals("HostUI 0.1.0 · 6 surfaces", text(list, "viewer.header"))
    }
  }

  @Test
  fun theFormHasAControlForEveryAdmittedType() {
    ViewerData.override = Viewer.everyKind
    Viewer.openSurface("Profile").use { scenario ->
      val screen = activity(scenario)
      type(screen, "field.userName", "Ada")
      check(screen, "present.filter", true)
      check(screen, "field.filter.all", true)
      type(screen, "field.limit", "25")
      check(screen, "field.compact", true)
      check(screen, "present.address", true)
      type(screen, "field.address.street", "Main 1")
      check(screen, "present.address.zip", true)
      type(screen, "field.address.zip", "08001")
      click(screen, "add.tags")
      click(screen, "add.tags")
      type(screen, "field.tags[0]", "a")
      type(screen, "field.tags[1]", "b")
      click(screen, "remove.tags[0]")
      assertEquals("b", text(screen, "field.tags[0]"))
      click(screen, "viewer.apply")
      awaitText(screen, "viewer.props.json", """{"address":{"street":"Main 1","zip":"08001"},"compact":true,"filter":"all","limit":25,"tags":["b"],"userName":"Ada"}""")
      waitReact("Profile of Ada")
      // Switching an optional prop off leaves it out.
      check(screen, "present.filter", false)
      check(screen, "present.address", false)
      click(screen, "viewer.apply")
      awaitText(screen, "viewer.props.json", """{"compact":true,"limit":25,"tags":["b"],"userName":"Ada"}""")
    }
  }

  @Test
  fun aNumberThatDoesNotParseIsReportedAndNothingIsApplied() {
    Viewer.openSurface("Counter").use { scenario ->
      val screen = activity(scenario)
      type(screen, "field.count", "12abc")
      click(screen, "viewer.apply")
      assertEquals("count: \"12abc\" is not a number", text(screen, "viewer.form.errors"))
      assertEquals("""{"count":0}""", text(screen, "viewer.props.json"))
    }
  }

  @Test
  fun applyUpdatesThePropsOfTheOpenSurfaceWithoutRemount() {
    Viewer.openSurface("Counter").use { scenario ->
      val screen = activity(scenario)
      waitReact("Native count: 0")
      awaitText(screen, "viewer.hosts", "Hosts 1 · mounts 1")
      val ids = text(screen, "viewer.hosts.ids")
      type(screen, "field.count", "7")
      click(screen, "viewer.apply")
      waitReact("Native count: 7")
      assertEquals(ids, text(screen, "viewer.hosts.ids"))
      assertEquals("Hosts 1 · mounts 1", text(screen, "viewer.hosts"))
      assertEquals("States live", text(screen, "viewer.hosts.states"))
    }
  }

  @Test
  fun theSameSurfaceAsScreenBlockAndListCell() {
    Viewer.openSurface("Counter").use { scenario ->
      val screen = activity(scenario)
      // Block: width and height change the host's size, not the host.
      awaitText(screen, "viewer.hosts", "Hosts 1 · mounts 1")
      val ids = text(screen, "viewer.hosts.ids")
      click(screen, "viewer.block.width.minus")
      click(screen, "viewer.block.height.plus")
      assertEquals("Host size 300 × 200 dp · content size: not reported by the public API", text(screen, "viewer.block.size"))
      awaitTrue("the block host is 300 × 200 dp") {
        val host = screen.window.decorView.findViewWithTag<ViewGroup>("viewer.block")
        host.width == Ui.dp(screen, 300) && host.height == Ui.dp(screen, 200)
      }
      assertEquals(ids, text(screen, "viewer.hosts.ids"))
      assertEquals("Hosts 1 · mounts 1", text(screen, "viewer.hosts"))

      // List cell: four rows of a native ListView, one host each; Apply reaches every row without a new mount.
      check(screen, "viewer.frame.cell", true)
      awaitText(screen, "viewer.hosts", "Hosts 4 · mounts 1,1,1,1")
      assertEquals(4, Viewer.onMain { (view(screen, "viewer.cells") as ListView).childCount })
      type(screen, "field.count", "9")
      click(screen, "viewer.apply")
      awaitTrue("four rows show the applied count") { Viewer.reactCount("Native count: 9") == 4 }
      assertEquals("Hosts 4 · mounts 1,1,1,1", text(screen, "viewer.hosts"))

      // Screen: a SurfaceFragment in its own Activity shows the applied props.
      check(screen, "viewer.frame.screen", true)
      awaitTrue("the list's hosts are closed") { screen.session.openHostIds.isEmpty() }
      click(screen, "viewer.screen.open")
      waitReact("Native count: 9")
      val close = Viewer.device.wait(Until.findObject(By.text("Close")), Viewer.TIMEOUT_MS)
      assertNotNull(close)
      close.click()
      assertTrue(Viewer.device.wait(Until.gone(By.text("Native count: 9")), Viewer.TIMEOUT_MS))
    }
  }

  @Test
  fun aPresetFromTheRepositoryOpensWithItsProps() {
    Viewer.openSurface("Profile").use { scenario ->
      val screen = activity(scenario)
      click(screen, "preset.Ada")
      waitReact("Profile of Ada")
      assertEquals("""{"userName":"Ada"}""", text(screen, "viewer.props.json"))
      assertEquals("Ada", text(screen, "field.userName"))
      assertEquals("Ada ✓", text(screen, "preset.Ada"))
    }
  }

  @Test
  fun invalidPresetsAreListedWithFileAndReason() {
    ViewerData.override = Viewer.everyKind
    ActivityScenario.launch(SurfaceListActivity::class.java).use { scenario ->
      assertEquals("src/surfaces/Wizard.presets.json: presets[0].props.step: unknown property", text(activity(scenario), "viewer.problem.0"))
    }
  }

  @Test
  fun theTimingsShowTheBootStagesAndEachMount() {
    Viewer.openSurface("Counter").use { scenario ->
      awaitText(activity(scenario), "viewer.hosts", "Hosts 1 · mounts 1")
    }
    ActivityScenario.launch(TimingsActivity::class.java).use { scenario ->
      val timings = activity(scenario)
      for (stage in listOf("createHermes", "prepareBytecode", "evaluate")) {
        assertTrue("$stage: ${text(timings, "timing.boot.$stage")}", text(timings, "timing.boot.$stage").startsWith("$stage  "))
      }
      assertTrue(text(timings, "timing.mount.Counter.block").matches(Regex("Counter · block\nmount ran \\d+\\.\\d ms")))
    }
  }
}
