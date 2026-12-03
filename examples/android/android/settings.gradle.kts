pluginManagement {
  repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
  repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
  repositories {
    google()
    mavenCentral()
    // The local Maven repository `nuib package` writes in examples/surfaces (its default output directory).
    // To consume a released artifact instead, replace this line with the release's repository (see README.md).
    maven { url = uri("../../surfaces/.nuib/out/android/maven") }
  }
}
rootProject.name = "HostAndroid"
include(":app")
