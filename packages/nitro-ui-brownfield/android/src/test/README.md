# Unit tests of the development units (Android)

JVM tests of `src/development/.../DevelopmentSource.kt` (where a development build finds its dev server: the pairing
file, then the URL recorded in the AAR's asset `nitro-ui-brownfield/dev-server`; `off` means no server; an empty
value falls through) and `DevelopmentProbe.kt` (the 2 s probe). No device is needed.

`MemoryPressureCallbacksTest.kt` tests `src/main/.../MemoryPressureCallbacks.kt`: which `onTrimMemory` levels ask for
a collection. It does not cover the registration on the `Application` in `BrownfieldRuntime.configure`, which needs a
real one.

The module builds only inside a Gradle build that includes Nitro UI's `:runtime` project and this library from
source. From the Android directory of such a build:

```sh
./gradlew :nitro-ui-brownfield:testDebugUnitTest
```

The units are in the debug source set only, so the tests are mapped to `testDebug`; `testReleaseUnitTest` has none.
Reading the asset itself (`application.assets.open`) is not covered here; the binary host's instrumented tests run a
dev AAR packaged by `nuib package --variant dev`.
