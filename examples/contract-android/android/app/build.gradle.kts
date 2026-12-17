plugins {
  id("com.android.application")
  id("org.jetbrains.kotlin.android")
  id("com.margelo.nitroui")
}

android {
  namespace = "dev.nitroui.brownfield.example.contract.android"
  compileSdk = 36
  ndkVersion = "29.0.14206865"
  defaultConfig {
    applicationId = "dev.nitroui.brownfield.example.contract.android"
    minSdk = 26
    targetSdk = 36
    versionCode = 1
    versionName = "1.0"
  }
  // No keystore in the repository: debug builds use the Android SDK's default debug key, which Gradle creates
  // on first use.
  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
}

kotlin { jvmToolchain(17) }

dependencies {
  implementation(project(":nitro-ui-brownfield"))
  implementation(project(":nitro-ui-brownfield-contract"))
}
