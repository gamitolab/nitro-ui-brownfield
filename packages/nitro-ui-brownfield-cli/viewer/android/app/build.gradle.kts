import java.util.Properties

plugins {
  id("com.android.application")
  id("org.jetbrains.kotlin.android")
}

@Suppress("UNCHECKED_CAST")
val viewer = gradle.extra["viewer"] as Properties

android {
  namespace = "dev.nitroui.brownfield.viewer"
  compileSdk = 36
  defaultConfig {
    applicationId = viewer.getProperty("applicationId")
    minSdk = viewer.getProperty("minSdk").toInt()
    targetSdk = 36
    versionCode = 1
    versionName = "1.0"
    testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
  }
  // Signed with the Android SDK's default debug key; `nuib dev` re-signs every staged copy with the same key, so it
  // installs over the previous one (data and pairing kept). See defaultDebugKeystore in src/viewer/android.ts.
  // The one generated source: Artifact.kt, the artifact's typed catalogue and start (src/viewer/android.ts).
  sourceSets.getByName("main").java.srcDir("src/generated/java")
  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
}

kotlin { jvmToolchain(17) }

dependencies {
  implementation(viewer.getProperty("coordinate"))
  androidTestImplementation("androidx.test:runner:1.6.2")
  androidTestImplementation("androidx.test:core-ktx:1.6.1")
  androidTestImplementation("androidx.test.ext:junit-ktx:1.2.1")
  androidTestImplementation("androidx.test.uiautomator:uiautomator:2.3.0")
}
