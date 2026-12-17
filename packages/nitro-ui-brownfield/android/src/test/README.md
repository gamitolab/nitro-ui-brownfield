# Unit tests of the development units (Android)

JVM tests of `src/development/.../DevelopmentSource.kt` (where a development build finds its dev server: the pairing
file, then the URL recorded in the AAR's asset `nitro-ui-brownfield/dev-server`; `off` means no server; an empty
value falls through) and `DevelopmentProbe.kt` (the 2 s probe). No device is needed.

`MemoryPressureCallbacksTest.kt` tests `src/main/.../MemoryPressureCallbacks.kt`: which `onTrimMemory` levels ask for
a collection. It does not cover the registration on the `Application` in `BrownfieldRuntime.configure`, which needs a
real one.

In `nitroui/brownfield/` also: `SurfaceActivityTrackerTest` (the activity rule of `SurfaceActivityTracker.kt`: a surface
shown again is renumbered, and its order is kept across Activity-wide pauses), `BrownfieldRuntimeListenerTest` (the
listener's newer callbacks default to doing nothing, so older listeners still compile and work) and
`JavaScriptStackTest` (how `JavaScriptStack.kt` tells that a JavaScript call is on the stack, which defers a restart
or a configuration). How the hosts feed the tracker, and the order of the runtime notifications with a real
`JSRuntime`, need an emulator: the example app's instrumented `SurfaceActivityTest` covers them.

The module builds only inside a Gradle build that includes Nitro UI's `:runtime` project and this library from
source. From the Android directory of such a build:

```sh
./gradlew :nitro-ui-brownfield:testDebugUnitTest
```

The units are in the debug source set only, so the tests are mapped to `testDebug`; `testReleaseUnitTest` has none.
Reading the asset itself (`application.assets.open`) is not covered here; the binary host's instrumented tests run a
dev AAR packaged by `nuib package --variant dev`.
