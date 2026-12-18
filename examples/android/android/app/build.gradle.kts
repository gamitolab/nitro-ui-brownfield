plugins {
  id("com.android.application")
  id("org.jetbrains.kotlin.android")
}

android {
  namespace = "com.example.hostandroid"
  compileSdk = 36
  defaultConfig {
    applicationId = "dev.nitroui.brownfield.example.android"
    minSdk = 26
    targetSdk = 36
    versionCode = 1
    versionName = "1.0"
    // AndroidJUnitRunner, plus the first entry into the contract library off the main thread (FirstEntryTest).
    testInstrumentationRunner = "com.example.hostandroid.HostTestRunner"
    // The AAR carries its native libraries for arm64-v8a only, while Cronet (from its POM) brings more ABIs: without
    // this filter a device whose primary ABI is another one would find no libNitroUIRuntime.so and crash.
    ndk { abiFilters += "arm64-v8a" }
  }
  // No keystore in the repository: debug builds use the Android SDK's default debug key, which Gradle creates
  // on first use. Release is signed with that same key only so the example installs next to its tests.
  buildTypes {
    getByName("release") {
      signingConfig = signingConfigs.getByName("debug")
    }
    // Release, minified with R8: the AAR's consumer keep rules apply, so the contract library's lookups by name run
    // as in a shrunk app. `-PhostTestBuildType=minifiedRelease` runs the instrumented tests against it.
    create("minifiedRelease") {
      initWith(getByName("release"))
      isMinifyEnabled = true
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "minified-test-rules.pro")
      matchingFallbacks += "release"
    }
  }
  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
  // `-PhostTestBuildType=release` (or `minifiedRelease`) runs the instrumented tests against that build.
  testBuildType = providers.gradleProperty("hostTestBuildType").getOrElse("debug")
}

kotlin { jvmToolchain(17) }

dependencies {
  // The artifact `nuib package` builds from examples/surfaces (brownfield.android: group, artifact; brownfield.version).
  implementation("com.gamitolab:nitro-ui-brownfield-example:0.1.0")
  androidTestImplementation("androidx.test:runner:1.6.2")
  androidTestImplementation("androidx.test:core-ktx:1.6.1")
  androidTestImplementation("androidx.test.ext:junit-ktx:1.2.1")
  androidTestImplementation("androidx.test.uiautomator:uiautomator:2.3.0")
}
