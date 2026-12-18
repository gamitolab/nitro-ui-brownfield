# Android example

An existing Android app built with Views and Fragments. Its native menu pushes a React surface as a full screen
(`Profile`) on the app's own Fragment back stack, and opens a native Activity that embeds a React block (`Counter`) and
changes its props from native `−` and `+` buttons. Everything else is plain Android.

The app consumes the React project in [`../surfaces`](../surfaces) as **one Maven dependency**:
`com.gamitolab:nitro-ui-brownfield-example:0.1.0`, an AAR that `nuib package` writes to the local Maven
repository `examples/surfaces/.nuib/out/android/maven`. The generated Kotlin API is in package
`com.gamitolab.hostui` (`HostUI.start`, `Profile.fragment(userName)`, `Counter.view(context, count)`); the
library's API is in `nitroui.brownfield`. The app has no JavaScript, no Node or Bun step and no CMake of its own.

## Prerequisites

See [the requirements page](https://nuib.gamitolab.com/start/requirements/). In short: Bun, JDK 17, the Android SDK with platform 36,
the NDK and CMake versions the requirements page lists (packaging compiles the native engine), and an arm64-v8a
emulator or device: the AAR's native libraries are arm64-v8a only. It runs on Nitro UI 0.6.1, the version the library in this repository supports; the `nuib patches install` step below applies the library's patches to it.

## From a clean clone to the surface on screen

These steps are for a clone of the repository, where the two packages are built from source. If you only have the `examples/` directory and install the packages from a registry, follow [INSTALL.md](../../INSTALL.md) instead: run `bun install` and `bunx nuib patches install` inside `examples/surfaces`, then continue here from the packaging step.

From the repository root:

```sh
bun install
bun run --cwd packages/nitro-ui-brownfield-cli build   # the nuib command is the CLI's compiled output
bun install                                            # links nuib now that it exists
cd examples/surfaces
./node_modules/.bin/nuib patches install --app ../..   # applies the Nitro UI patches; Bun reads them only from the root package.json
cd ../.. && bun run build && cd examples/surfaces      # builds the library against the patched Nitro UI
bun run nitro:prepare                                  # nitro-ui prepare --clean
bun run package --platform android                     # nuib package; the first run takes several minutes
```

Then build and install the app with its Gradle wrapper, on the emulator or device `adb devices` lists (set
`ANDROID_SERIAL=<serial>` when more than one is connected), and launch it:

```sh
cd ../android/android
./gradlew :app:installDebug
# No local device? ./gradlew :app:assembleDebug writes app/build/outputs/apk/debug/app-debug.apk to install elsewhere.
adb shell am start -n dev.nitroui.brownfield.example.android/com.example.hostandroid.MainActivity
```

Or open `examples/android/android` in Android Studio and run the `app` configuration.

On screen: "Native menu". "Full-screen React surface" shows "Profile of Ada"; "Embedded React block" shows a green
block "Native count: 0" that follows the native buttons.

The app also uses the contracts of `examples/surfaces` (`src/app.contract.ts`), compiled into the AAR (package
`nitroui.brownfield.contract`): `AppContracts.kt` provides `AppServices` from `HostApplication.onCreate`, so the
profile shows "Hello Ada, from the native app" and its "Check in" button gets the app's answer. On the embedded block's
screen, "Add a message" sets the `messages` value the block shows, and "Ask the block" calls the block's
`CounterReport.describe()` and shows the answer under it.

Signing: debug builds use the Android SDK's default debug key, which Gradle creates on first use; no keystore is
committed. The release build is signed with that same key only so it installs next to its tests.

## Develop the React side

From `examples/surfaces`, `bun run dev android` (`nuib dev android`) packages the dev variant, points this app at it,
builds and installs it with this project's Gradle wrapper on the running emulator, starts the dev server and launches
the app; save a file in `examples/surfaces/src` and the change appears. `q` ends it and points the app back at the
release artifact. The app's source has nothing for development: only the resolved AAR changes.

## Tests

```sh
cd examples/android/android
./gradlew :app:connectedDebugAndroidTest
```

`ContractTest` checks the contracts through the AAR: React calls the app (the greeting, a sync call, and "Check in", a
Promise call), the app calls the block, and a value the app sets reaches the block. `FirstEntryTest` checks the first
entry into the contract library off the main thread: the tests' runner, `HostTestRunner`, makes a sync call from
another thread before the app's `Application.onCreate` runs; `am instrument` starts a new process for every run, so
that call is the first entry of the process. It fails with `WrongThread` and binds nothing. The runner then adds a
value listener from that thread, still unbound: the library hands it to the main thread, which binds and registers it.
The app's own entry on the main thread binds the library, and the test checks the listener hears the app's value.
`FirstEntryPromiseTest`, run on its own with `-e firstEntry promise`, makes the first entry a Promise call instead
(`CounterReport.describeLater()`, which only the `Counter` block provides): the library hands it to the main thread,
binds there, and the call settles with `NoProvider`, not `WrongThread`.
`HostCasesTest` opens both screens and checks what survives an Activity re-creation. `RecreationTest` re-creates
`RecreatedBlockActivity`, a screen the menu does not list, which builds its block in three ways: with a new descriptor
each time, with the descriptor it kept, and with that descriptor but only after a tap. It also re-creates a screen that
leaves when its surface reports `closed`, as an Activity that finishes and as one that pops a `SurfaceFragment`. `VariantTest` checks that the
release AAR ignores a dev server pairing; its dev cases run against the dev variant (after `nuib link --dev ../android`
in `examples/surfaces`), and the server-up case needs `-Pandroid.testInstrumentationRunnerArguments.devServer=<url>`
and a running `nuib dev` reachable from the device (`adb reverse tcp:<port> tcp:<port>`).
`-PhostTestBuildType=release` runs the tests against the release build, and `-PhostTestBuildType=minifiedRelease`
against a release build minified with R8, where the AAR's consumer keep rules apply (signed with the SDK's debug key
like the others; `minified-test-rules.pro` keeps the app's own classes and the library API the tests call):

```sh
./gradlew -PhostTestBuildType=minifiedRelease :app:connectedMinifiedReleaseAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class=com.example.hostandroid.ContractTest,com.example.hostandroid.FirstEntryTest
```
