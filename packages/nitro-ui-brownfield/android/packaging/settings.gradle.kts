// Packaging build: turns one React project into one release AAR (scripts/package-android.sh).
// `-PnitroUIProject=<dir>` names the React project; `nitro-ui prepare` must have run in it, so
// `<dir>/.nitro/android/paths.properties` points at the CLI, the runtime and the generated config.
pluginManagement {
  // The runtime project applies the CLI's Gradle plugin (bundle, framework C, images). This block
  // runs before the rest of the file, so it reads the paths itself.
  val project = providers.gradleProperty("nitroUIProject").orNull
  if (project != null) {
    val paths = java.util.Properties()
    file("$project/.nitro/android/paths.properties").reader(Charsets.UTF_8).use { paths.load(it) }
    includeBuild(File(paths.getProperty("cliDirectory"), "android/gradle-plugin"))
  }
  repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
  repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
  repositories { google(); mavenCentral() }
}
rootProject.name = "NitroUIBrownfieldPackaging"

val reactProject = providers.gradleProperty("nitroUIProject").orNull
  ?: error("Pass -PnitroUIProject=<React project directory> (see scripts/package-android.sh).")
val nitro = java.util.Properties()
file("$reactProject/.nitro/android/paths.properties").reader(Charsets.UTF_8).use { nitro.load(it) }


include(":runtime", ":nitro-ui-brownfield", ":aar")
project(":runtime").projectDir = file(nitro.getProperty("runtimeDirectory"))
project(":nitro-ui-brownfield").projectDir = file("../library")
val configDirectory = nitro.getProperty("configDirectory")
// `-PbrownfieldBuildDirectory=<dir>` (scripts/package-android.sh passes it): this build's own projects write their build
// directories there, one per project, instead of inside the installed library (node_modules). `:runtime` keeps the
// build directory nitro-ui-runtime's Gradle project sets (under the React project's .nitro).
val buildDirectory = providers.gradleProperty("brownfieldBuildDirectory").orNull?.let { File(it) }
gradle.beforeProject {
  extensions.extraProperties.set("nitroUIConfigDirectory", configDirectory)
  if (buildDirectory != null && path != ":runtime") layout.buildDirectory.set(buildDirectory.resolve(if (path == ":") "root" else name))
}
