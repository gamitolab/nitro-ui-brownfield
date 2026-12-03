// The viewer app. `nuib dev` renders this template into its cache and writes `viewer.properties` next to
// this file: the local Maven repository `nuib package --variant dev` wrote, the artifact's coordinate, the viewer's
// application id and minimum SDK. Nothing in the template names a project.
import java.util.Properties

val viewer = Properties().apply {
  val file = settings.rootDir.resolve("viewer.properties")
  check(file.exists()) { "viewer.properties is missing: render the viewer with nuib dev (or scripts/render.ts)" }
  file.inputStream().use { load(it) }
}
gradle.extra["viewer"] = viewer

pluginManagement {
  repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
  repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
  repositories {
    // The artifact (dev variant) resolves from the local repository only; its POM's dependencies from the usual ones.
    exclusiveContent {
      forRepository { maven { name = "nuibViewerArtifact"; url = uri(viewer.getProperty("repository")) } }
      filter { includeModule(viewer.getProperty("group"), viewer.getProperty("artifact")) }
    }
    google()
    mavenCentral()
  }
}
rootProject.name = "Viewer"
include(":app")
