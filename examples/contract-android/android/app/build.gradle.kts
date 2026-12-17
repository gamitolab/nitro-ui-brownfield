plugins {
  id("com.android.application")
  id("org.jetbrains.kotlin.android")
  id("com.margelo.nitroui")
}

android {
  namespace = "dev.nitroui.brownfield.contract.android"
  compileSdk = 36
  ndkVersion = "29.0.14206865"
  defaultConfig {
    applicationId = "dev.nitroui.brownfield.contract.android"
    minSdk = 26
    targetSdk = 36
    versionCode = 1
    versionName = "1.0"
  }
  buildTypes {
    getByName("debug") { signingConfig = signingConfigs.getByName("debug") }
    // Example app only: signed with the debug key.
    getByName("release") { signingConfig = signingConfigs.getByName("debug") }
  }
}

dependencies {
  implementation(project(":nitro-ui-brownfield"))
  implementation(project(":nitro-ui-brownfield-contract"))
}
