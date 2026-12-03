plugins {
  id("com.android.library") version "8.13.2" apply false
  id("org.jetbrains.kotlin.android") version "2.2.0" apply false
}

// `-PbrownfieldVariant=release|dev` (delivery map, section 9). Both build the release build type, so Hermes, the
// engine's C++ and the embedded content (bytecode, compiled framework) are the release ones. The dev variant adds,
// to that same release build, the pieces nitro-ui-runtime gives only to its debug build type: nitro-ui-dev's
// Kotlin and its native module (`-DNITRO_UI_DEV_TOOLS=ON`). The library module adds its development loading
// (`library/build.gradle.kts` reads the same property). Nothing else changes.
val variant = providers.gradleProperty("brownfieldVariant").getOrElse("release")
check(variant == "release" || variant == "dev") { "brownfieldVariant must be release or dev, got $variant" }
if (variant == "dev") {
  val configDirectory = file(extra["nitroUIConfigDirectory"] as String)
  val packages = groovy.json.JsonSlurper().parse(configDirectory.resolve("packages.json")) as Map<*, *>
  val dev = file((packages["packages"] as Map<*, *>)["nitro-ui-dev"] as String? ?: error("nitro-ui-dev is not prepared in $configDirectory"))
  project(":runtime") {
    pluginManager.withPlugin("com.android.library") {
      extensions.configure<com.android.build.api.dsl.LibraryExtension> {
        buildTypes.getByName("release").externalNativeBuild.cmake.arguments += "-DNITRO_UI_DEV_TOOLS=ON"
        sourceSets.getByName("release").java.srcDirs(dev.resolve("android/src/main/java"), dev.resolve("nitrogen/generated/android/kotlin"))
      }
    }
  }
}

// Path prefix maps for every native compile of the runtime (its C, C++ and assembly, the engine, Hermes and the
// third-party code it builds), so neither the stripped libraries in the AAR nor the unstripped ones nuib keeps for
// symbolication name a path of the build machine: `__FILE__` in assertions, DWARF compilation directories and file
// names. `nuib package` passes the maps (`-PbrownfieldPrefixMap`, JSON pairs; see the CLI's src/platform/prefix-map.ts):
// the home directory becomes ~ and the workspace becomes ., each also by its real path. Clang applies the LAST
// matching map, so the general one comes first. Without the property (scripts/package-android.sh run by hand) the
// same two prefixes are derived here, as nuib does: the home directory, and the workspace, the first directory with a
// bun.lock at or above the React project (`-PnitroUIProject`), else the project. Not a path relative to this file: the
// installed library may sit in node_modules/.bun/<name>@<version>/node_modules/. Paths with spaces are not supported:
// AGP and CMake split flags on spaces.
val reactProject = file(providers.gradleProperty("nitroUIProject").get()).canonicalFile
val workspace = generateSequence(reactProject) { it.parentFile }.firstOrNull { it.resolve("bun.lock").isFile } ?: reactProject
val prefixMaps: List<Pair<String, String>> = providers.gradleProperty("brownfieldPrefixMap").orNull?.let { json ->
  (groovy.json.JsonSlurper().parseText(json) as List<*>).map { pair -> (pair as List<*>).let { it[0] as String to it[1] as String } }
} ?: listOf(file(System.getProperty("user.home")) to "~", workspace to ".").flatMap { (directory, to) ->
  listOf(directory.absolutePath to to, directory.canonicalPath to to).distinct()
}
prefixMaps.forEach { (from, _) -> check(!from.contains(' ')) { "brownfieldPrefixMap: a path with a space is not supported: $from" } }
val prefixMapFlags = prefixMaps.map { (from, to) -> "-ffile-prefix-map=$from=$to" }
project(":runtime") {
  pluginManager.withPlugin("com.android.library") {
    extensions.configure<com.android.build.api.dsl.LibraryExtension> {
      // Both variants build the release build type (above), so this one build type carries the maps.
      buildTypes.getByName("release").externalNativeBuild.cmake {
        cFlags += prefixMapFlags
        cppFlags += prefixMapFlags
        arguments += "-DCMAKE_ASM_FLAGS=${prefixMapFlags.joinToString(" ")}"
      }
    }
  }
}
