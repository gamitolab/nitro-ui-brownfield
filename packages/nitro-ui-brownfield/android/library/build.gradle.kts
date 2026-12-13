// The library's own Gradle module (`:nitro-ui-brownfield`). Its Kotlin used to compile inside the
// CLI's `:runtime` project, where `internal` was no boundary. A build that includes this
// project makes `../build.gradle` drop the same sources from `:runtime`, so each class compiles once.
//
// The sources stay where they are: the hand-written API (`../src/main/java`) and the Nitrogen
// bindings (`../../nitrogen/generated/android/kotlin`). They must share one Kotlin module: the
// generated spec names `HybridSurfaceRegistry`, which is `internal` here.
plugins {
  id("com.android.library")
  id("org.jetbrains.kotlin.android")
}

android {
  namespace = "nitroui.brownfield"
  compileSdk = 36
  defaultConfig {
    minSdk = 26
    consumerProguardFiles("consumer-rules.pro")
  }
  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
  sourceSets["main"].java.srcDirs(
    file("../src/main/java"),
    file("../../nitrogen/generated/android/kotlin"),
  )
  // The typed facade `nuib package` generates from the project's TypeScript contract (part 1 of the facade,
  // delivery map section 8), in its own package. Only the packaging build passes it; source builds have none.
  providers.gradleProperty("brownfieldGeneratedSources").orNull?.let { sourceSets["main"].java.srcDir(file(it)) }
  // Development loading (delivery map, section 9): it uses nitro-ui-dev's classes, which only the runtime's debug
  // build type has, so it compiles into Debug source builds and into the dev variant of the packaged artifact
  // (`-PbrownfieldVariant=dev`, which also gives the runtime's release build those classes; packaging/build.gradle.kts).
  // A release build contains none of it: the main code finds it by name and runs without it.
  val development = file("../src/development/java")
  sourceSets["debug"].java.srcDir(development)
  if (providers.gradleProperty("brownfieldVariant").orNull == "dev") sourceSets["release"].java.srcDir(development)
  // JVM unit tests of the development units (`DevelopmentSource.kt`, `DevelopmentProbe.kt`). Those units are in the
  // debug source set only, so the tests are too: `:nitro-ui-brownfield:testDebugUnitTest` from a host's Gradle
  // build (command in ../src/test/README.md); the release unit tests have none.
  sourceSets["testDebug"].java.srcDir(file("../src/test/java"))
  // The dev tools' objects create a main-thread Handler when they load; on the JVM the Android stubs return defaults
  // instead of throwing, so the no-surface test (NoSurfaceOnScreenTest) can reach them. No other test uses Android APIs.
  testOptions { unitTests.isReturnDefaultValues = true }
}

// The setup of the Nitro modules that Nitro UI ties to NitroActivity (`GeneratedModuleSetup`), generated from the
// project's modules. A build without this module applies the same file to `:runtime` (`../build.gradle`).
apply(from = "../module-setup.gradle")

kotlin {
  compilerOptions {
    jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    moduleName.set("nitro-ui-brownfield")
  }
}

// The library calls two `internal` members of the runtime's `JSRuntime` (`setActive`,
// `handleMemoryPressure`), which worked while both compiled in one module. The runtime is declared a
// friend module of the library: the library sees the runtime's `internal` members, while the app
// still sees none of the library's. Making those two members public in nitro-ui-runtime would
// remove this block.
val runtimeBuildDirectory = project(":runtime").layout.buildDirectory
tasks.withType<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>().configureEach {
  friendPaths.from(libraries.filter { it.startsWith(runtimeBuildDirectory.get().asFile) })
}

dependencies {
  // Public signatures use these (SurfaceFragment is a Fragment, SurfaceHostView a FrameLayout).
  api("androidx.fragment:fragment-ktx:1.8.9")
  api("androidx.appcompat:appcompat:1.8.0")
  implementation("androidx.annotation:annotation:1.9.1")
  // The engine: Nitro core, renderer and runtime. Not `api`: no public signature names it.
  implementation(project(":runtime"))
  // The Nitrogen bindings use fbjni's HybridData and the DoNotStrip annotation.
  implementation("com.facebook.fbjni:fbjni:0.7.0")
  implementation("com.facebook.yoga:proguard-annotations:1.19.0")
  testImplementation("junit:junit:4.13.2")
}
