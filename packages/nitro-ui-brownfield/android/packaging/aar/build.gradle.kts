// One AAR for the native app, merged from the release AARs AGP already builds:
// - `:runtime` gives the stripped native libraries (runtime with the compiled framework, Hermes, JSI,
//   fbjni, libc++), the React project's bytecode (`assets/main.js`), its images, manifest and keep rules;
// - `:nitro-ui-brownfield` gives the library's classes and keep rules;
// - `:nitro-ui-brownfield-contract`, only in a build for a project with contracts (settings.gradle.kts), gives the
//   contract library's classes (its runtime and the project's generated code) and keep rules; its manifest is not
//   merged (the library binds at the first entry, found by name, not through a manifest entry);
// - fbjni's classes come inside: as a POM dependency its own, older
//   libc++_shared.so collides with the runtime's in every app.
// Every other dependency (AndroidX, coroutines, Cronet, ...) is declared in the POM, so the app's
// Gradle resolves one copy of each. AGP's fused-library plugin was tried first and rejected: it
// bundles unstripped native libraries and fbjni's libraries for ABIs the runtime does not build.
import org.gradle.api.tasks.bundling.Zip

plugins {
  base
  `maven-publish`
}

evaluationDependsOn(":runtime")
evaluationDependsOn(":nitro-ui-brownfield")
val contractPath = ":nitro-ui-brownfield-contract"
val hasContract = rootProject.findProject(contractPath) != null
if (hasContract) evaluationDependsOn(contractPath)

val coordinates = mapOf(
  "group" to providers.gradleProperty("brownfieldGroup").getOrElse("dev.nitroui.brownfield.delivery"),
  "artifact" to providers.gradleProperty("brownfieldArtifact").getOrElse("nitro-ui-brownfield"),
  "version" to providers.gradleProperty("brownfieldVersion").getOrElse("0.1.0"),
)
val fbjniCoordinates = "com.facebook.fbjni:fbjni:0.7.0"

fun releaseAar(path: String) = project(path).tasks.named<Zip>("bundleReleaseAar").flatMap { it.archiveFile }
val runtimeAar = releaseAar(":runtime")
val libraryAar = releaseAar(":nitro-ui-brownfield")
val contractAars = if (hasContract) listOf(releaseAar(contractPath)) else emptyList()
val fbjni = configurations.create("fbjniAar") { isTransitive = false }
dependencies { add(fbjni.name, "$fbjniCoordinates@aar") }

// Each input's classes.jar, unpacked under a name of its own first.
val inputDirectory = layout.buildDirectory.dir("merge/inputs")
val extractClasses = tasks.register<Sync>("extractClasses") {
  into(inputDirectory)
  from(runtimeAar.map { zipTree(it) }) { include("classes.jar"); rename { "runtime.jar" } }
  from(libraryAar.map { zipTree(it) }) { include("classes.jar"); rename { "library.jar" } }
  from(fbjni.elements.map { files -> zipTree(files.single()) }) { include("classes.jar"); rename { "fbjni.jar" } }
  contractAars.forEach { aar -> from(aar.map { zipTree(it) }) { include("classes.jar"); rename { "contract.jar" } } }
}

// The library's packages. Its own module compiles them here, and `:runtime` compiles them in a build without that
// module (`nitro-ui android`). Both builds use one build tree (`<project>/.nitro/android/runtime-build`, fixed by
// nitro-ui-runtime), and after a Release build of the app Gradle leaves `package-info.class` of the library in
// `:runtime`'s Java output, though `:runtime` no longer lists that source. Such a leftover is not `:runtime`'s class.
// The contract library's Nitro package likewise comes from its own project only (`nitroui/brownfield/**` covers its
// API package).
val libraryPackages = listOf("com/margelo/nitro/brownfield/**", "nitroui/brownfield/**", "com/margelo/nitro/nitrouibrownfieldcontract/**")

// Duplicates fail the build: the inputs must not share a class.
val mergeClasses = tasks.register<Jar>("mergeClasses") {
  dependsOn(extractClasses)
  archiveFileName.set("classes.jar")
  destinationDirectory.set(layout.buildDirectory.dir("merge"))
  isPreserveFileTimestamps = false
  isReproducibleFileOrder = true
  duplicatesStrategy = DuplicatesStrategy.FAIL
  val directory = inputDirectory.get().asFile
  from(zipTree(directory.resolve("runtime.jar"))) { exclude(libraryPackages) }
  from(zipTree(directory.resolve("library.jar")))
  if (hasContract) from(zipTree(directory.resolve("contract.jar")))
  from(zipTree(directory.resolve("fbjni.jar"))) { exclude("META-INF/**") }
  exclude("META-INF/MANIFEST.MF")
}

val mergeKeepRules = tasks.register("mergeKeepRules") {
  val output = layout.buildDirectory.file("merge/proguard.txt")
  inputs.files(listOf(runtimeAar, libraryAar) + contractAars)
  outputs.file(output)
  doLast {
    val rules = (listOf(runtimeAar, libraryAar) + contractAars).joinToString("\n") { aar ->
      zipTree(aar.get().asFile).matching { include("proguard.txt") }.files.joinToString("\n") { it.readText() }
    }
    // fbjni ships no rules; its classes are called from native code by name.
    output.get().asFile.writeText(rules + "\n-keep class com.facebook.jni.** { *; }\n")
  }
}

// Which variant this AAR is (`-PbrownfieldVariant`, packaging/build.gradle.kts): an asset the app's APK carries, so
// `nuib dev android` and the pairing can read it from the installed app with `unzip` over adb and refuse a release build. Both
// variants carry it; the library itself never reads it.
val variant = providers.gradleProperty("brownfieldVariant").getOrElse("release")
val writeVariant = tasks.register("writeVariant") {
  val output = layout.buildDirectory.file("merge/variant/nitro-ui-brownfield/variant")
  inputs.property("variant", variant)
  outputs.file(output)
  doLast { output.get().asFile.writeText("$variant\n") }
}

// The dev variant only: the dev server it tries at launch (`-PbrownfieldDevServer`), one line in the asset
// `nitro-ui-brownfield/dev-server`, which the library's development loading reads. The release AAR has no such asset.
val devServer = providers.gradleProperty("brownfieldDevServer").orNull
check(variant == "dev" || devServer == null) { "brownfieldDevServer is for the dev variant only" }
val writeDevServer = tasks.register("writeDevServer") {
  val output = layout.buildDirectory.file("merge/dev-server/nitro-ui-brownfield/dev-server")
  inputs.property("devServer", devServer ?: "")
  outputs.file(output)
  doLast { output.get().asFile.writeText("$devServer\n") }
}

val mergeAar = tasks.register<Zip>("mergeAar") {
  archiveFileName.set("${coordinates.getValue("artifact")}-${coordinates.getValue("version")}.aar")
  destinationDirectory.set(layout.buildDirectory.dir("outputs"))
  isPreserveFileTimestamps = false
  isReproducibleFileOrder = true
  duplicatesStrategy = DuplicatesStrategy.FAIL
  from(runtimeAar.map { zipTree(it) }) { exclude("classes.jar", "proguard.txt") }
  from(mergeClasses)
  from(mergeKeepRules)
  from(writeVariant) { into("assets/nitro-ui-brownfield") }
  if (devServer != null) from(writeDevServer) { into("assets/nitro-ui-brownfield") }
}

// The POM lists the external dependencies the projects declare (the contract library's too, when the build has it):
// `api` as compile scope (public signatures use them), `implementation` as runtime scope. Project dependencies and
// fbjni are inside.
fun declared(path: String, configuration: String) =
  project(path).configurations.getByName(configuration).dependencies
    .filterIsInstance<ExternalModuleDependency>()
    .filter { "${it.group}:${it.name}" != fbjniCoordinates.substringBeforeLast(':') }
    .map { Triple(it.group!!, it.name, it.version!!) }

publishing {
  publications {
    register<MavenPublication>("release") {
      groupId = coordinates.getValue("group")
      artifactId = coordinates.getValue("artifact")
      version = coordinates.getValue("version")
      artifact(mergeAar) { extension = "aar" }
      pom {
        packaging = "aar"
        withXml {
          val contract = if (hasContract) listOf(contractPath) else emptyList()
          val compile = declared(":nitro-ui-brownfield", "api") + declared(":runtime", "api") + contract.flatMap { declared(it, "api") } +
            Triple("org.jetbrains.kotlin", "kotlin-stdlib", org.jetbrains.kotlin.gradle.plugin.getKotlinPluginVersion(project(":runtime").logger))
          val runtime = declared(":nitro-ui-brownfield", "implementation") + declared(":runtime", "implementation") +
            contract.flatMap { declared(it, "implementation") }
          val scopes = LinkedHashMap<String, Pair<Triple<String, String, String>, String>>()
          for (dependency in compile) scopes.putIfAbsent("${dependency.first}:${dependency.second}", dependency to "compile")
          for (dependency in runtime) scopes.putIfAbsent("${dependency.first}:${dependency.second}", dependency to "runtime")
          val node = asNode().appendNode("dependencies")
          for ((dependency, scope) in scopes.values) {
            node.appendNode("dependency").apply {
              appendNode("groupId", dependency.first)
              appendNode("artifactId", dependency.second)
              appendNode("version", dependency.third)
              appendNode("scope", scope)
            }
          }
        }
      }
    }
  }
  repositories {
    maven {
      name = "local"
      url = uri(providers.gradleProperty("brownfieldRepository").getOrElse(layout.buildDirectory.dir("maven-repo").get().asFile.path))
    }
  }
}
