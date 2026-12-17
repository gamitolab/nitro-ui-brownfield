// The fixed Android runtime of nitro-ui-brownfield-contract: the core that needs neither Nitro nor the base,
// built and unit-tested on the JVM. The Android library that joins it to the Nitro core module is `library/`.
pluginManagement {
  repositories { gradlePluginPortal(); mavenCentral() }
}
dependencyResolutionManagement {
  repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
  repositories { mavenCentral() }
}
rootProject.name = "nitro-ui-brownfield-contract-android"
