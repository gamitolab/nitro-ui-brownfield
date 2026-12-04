pluginManagement {
  repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
  repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
  repositories {
    google()
    mavenCentral()
    // The local Maven repository `nuib package` writes in ../surfaces (its default output directory).
    maven { url = uri("../surfaces/.nuib/out/android/maven") }
  }
}
rootProject.name = "Showcase"
include(":app")
// The measurement maths, a plain JVM module tested without an emulator.
include(":instruments")
