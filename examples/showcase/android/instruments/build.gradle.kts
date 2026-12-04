// The measurement maths of the showcase as a plain JVM module (no Android classes), so its tests run on the
// development machine with `./gradlew :instruments:test`, no emulator. The app feeds it from FrameMetrics,
// Debug.getMemoryInfo and the library's callbacks (app/.../measure).
plugins { id("org.jetbrains.kotlin.jvm") }

kotlin { jvmToolchain(17) }

dependencies {
  testImplementation(kotlin("test-junit"))
  testImplementation("junit:junit:4.13.2")
  testImplementation("org.json:json:20240303")
}

tasks.test {
  // The fixtures the iOS tests read too; an input, so editing a fixture runs the tests again.
  val fixtures = rootDir.resolve("../shared/fixtures")
  inputs.dir(fixtures).withPropertyName("fixtures")
  systemProperty("fixtures.dir", fixtures.absolutePath)
}
