plugins {
  id("com.android.application")
  id("org.jetbrains.kotlin.android")
}

// The data set and the trail photos live once in ../shared. The photos are copied into a generated resource directory
// as drawable-nodpi, so React loads them by name (`{ resourceName: "trail_01" }`) and the native screens use the same
// files; trails.json is copied into generated assets.
val sharedDir = rootDir.resolve("../shared")
val trailResources = layout.buildDirectory.dir("generated/trailRes")
val trailAssets = layout.buildDirectory.dir("generated/trailAssets")
val copyTrailImages by tasks.registering(Copy::class) {
  from(sharedDir.resolve("images")) { include("*.png") }
  into(trailResources.map { it.dir("drawable-nodpi") })
}
val copyTrailData by tasks.registering(Copy::class) {
  from(sharedDir) { include("trails.json") }
  into(trailAssets)
}

android {
  namespace = "com.gamitolab.nuib.showcase"
  compileSdk = 36
  defaultConfig {
    applicationId = "com.gamitolab.nuib.showcase"
    minSdk = 26
    targetSdk = 36
    versionCode = 1
    versionName = "0.1.0"
    // The AAR carries its native libraries for arm64-v8a only.
    ndk { abiFilters += "arm64-v8a" }
  }
  sourceSets {
    getByName("main") {
      res.srcDir(trailResources)
      assets.srcDir(trailAssets)
    }
  }
  // No keystore in the repository: debug builds use the Android SDK's default debug key. Release is signed with that
  // same key only so it installs on a test device; it is a measuring build, not a store build.
  buildTypes {
    getByName("release") {
      signingConfig = signingConfigs.getByName("debug")
    }
  }
  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
}

tasks.named("preBuild") { dependsOn(copyTrailImages, copyTrailData) }

kotlin { jvmToolchain(17) }

dependencies {
  // The artifact `nuib package` builds from ../surfaces (brownfield.android: group, artifact; brownfield.version).
  implementation("com.gamitolab:nuib-showcase:0.1.0")
  // The measurement maths (../instruments), tested on the JVM.
  implementation(project(":instruments"))
  implementation("com.google.android.material:material:1.12.0")
}
