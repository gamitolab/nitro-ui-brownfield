pluginManagement {
  val nitro = java.util.Properties()
  val paths = file("../.nitro/android/paths.properties")
  val reader = paths.reader(Charsets.UTF_8)
  reader.use { nitro.load(it) }
  val cliDirectory = nitro.getProperty("cliDirectory")
  val pluginDirectory = File(cliDirectory, "android/gradle-plugin")
  includeBuild(pluginDirectory)
  repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
  repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
  repositories { google(); mavenCentral() }
}
rootProject.name = "ContractAndroid"

val nitro = java.util.Properties()
val paths = file("../.nitro/android/paths.properties")
val reader = paths.reader(Charsets.UTF_8)
reader.use { nitro.load(it) }
include(":app", ":runtime", ":nitro-ui-brownfield", ":nitro-ui-brownfield-contract")
val runtimePath = nitro.getProperty("runtimeDirectory")
val runtimeDirectory = file(runtimePath)
project(":runtime").projectDir = runtimeDirectory
// The base's own Gradle module; the app sees only its `nitroui.brownfield` API.
project(":nitro-ui-brownfield").projectDir = file("../node_modules/nitro-ui-brownfield/android/library")
// The contract library's Gradle module. `bun run contracts` links node_modules/nitro-ui-brownfield-contract to the
// copy that holds this app's generated contracts (README, "Where generated code lives").
project(":nitro-ui-brownfield-contract").projectDir = file("../node_modules/nitro-ui-brownfield-contract/android/library")
val configDirectory = nitro.getProperty("configDirectory")
gradle.beforeProject {
  extensions.extraProperties.set("nitroUIConfigDirectory", configDirectory)
}
