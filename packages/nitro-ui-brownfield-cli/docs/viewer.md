# The viewer app

The viewer is a small native app for working on a project's React surfaces without the real native app. `nuib dev ios --viewer`
builds it from a template in this package, using the project's own artifact (dev variant), and opens it on the
simulator (`nuib dev android --viewer`: the emulator), paired with the dev server. The viewer is opt-in: plain
`nuib dev ios` opens the host app instead. Both viewers read the same
data document and draw the same form.

It uses only the artifact's public API, the same way a real app does, so it also works as an integration test of that
API.

## What it does

- **Lists the surfaces.** Names come from the typed catalogue `<Name>.surfaces`. Each surface's props schema and
  presets come from the data `nuib dev` puts into the app.
- **Generates a props form from the schema.** Each admitted type gets a control:

  | Type | Control |
  | --- | --- |
  | string | text field |
  | number | text field, parsed when you tap Apply |
  | boolean | switch |
  | literal union | segmented picker on iOS, radio buttons on Android (a menu or drop-down above four members) |
  | optional | a switch that sets the prop or leaves it out, then the control |
  | nested object | indented section |
  | array | items you can remove, plus "Add" |

  Apply sends the props to every open host with `updateProps`, so the surface re-renders without a remount: same id,
  one mount. If a number does not parse, Apply shows an error and applies nothing.
- **Opens a surface from the form.** It builds the descriptor JSON `{"v":1,"id","name","props"}` and restores it with
  `SurfaceDescriptor.decode` (iOS) or `SurfaceDescriptor.fromJson` (Android). It never uses a constructor that takes
  a surface name.
- **Test frames.** The same surface and props in three frames:
  - **Screen:** a `SurfaceViewController` shown full screen (iOS); a `SurfaceFragment` filling its own Activity
    (Android).
  - **Block:** a `SurfaceHostView` whose width and height you set with sliders and ±20 pt (dp) buttons. It shows the
    size the host was given. The public API does not report the measured content size, on either platform.
  - **List cell:** a native list (SwiftUI `List`; Android `ListView`) with one host per row (4 by default, 1 to 12).
- **Presets.** Named cases from the repository, listed per surface. Tapping one loads its props into the form and
  applies them. Invalid presets are left out and listed on the first screen.
- **Timings.** The Timings screen shows the boot stages (`createHermes`, `prepareBytecode`, `evaluate`) and the mount
  of each surface opened, per frame. Each outcome is shown as the library reports it, for example `ran 12.3 ms`,
  `mergedInto(...)` or `alreadyDone`.
- **Development.** The viewer is paired like any app built with the dev variant. The development indicator, Fast
  Refresh, full reload and the developer menu all come from the library.

### Not built yet: the simulated host

The map's "Host simulado" answers calls from a surface to the app. Those calls belong to the communication block,
which is not built yet. `ViewerHostSimulator` (`viewer/ios/Viewer/SurfaceSession.swift`,
`viewer/android/app/src/main/java/dev/nitroui/brownfield/viewer/SurfaceSession.kt`) marks where that will go.
The contracts a project lists in `channels` are not part of the viewer data yet; when they are, the viewer data will
carry a form per contract, and an implementation of that protocol will answer each call from the form's values.

## `nuib dev ios --viewer`

```sh
cd <react project>
nuib dev ios --viewer --port 8090                 # dev server, then the viewer on the booted simulator
nuib dev ios --viewer --device <udid>             # pick the simulator when several are booted
nuib dev android --viewer --port 8091             # dev server, then the viewer on the connected emulator
nuib dev android --viewer --device emulator-5582  # pick the emulator when several are connected
```

The simulator or emulator is chosen first. When several are running and `--device` is missing, the viewer step stops
there and says so, before any packaging or build. The dev server keeps running. (`--viewer-device` is still accepted
as `--device`.)

The viewer embeds the dev variant. It has its own ids (`dev.nitroui.brownfield.delivery.viewer.*`), apart from the host app.

After the dev server answers, `nuib dev` (on iOS):

1. Packages the dev variant, simulator slice only, into `<project>/.nuib/viewer/ios/artifact`. Cached layers make
   this about 5 s. The first cold run compiles the engine (about 2 minutes).
   This directory is kept apart from `.nuib/out` and `.nuib/out-dev`, which apps reference.
2. Reads every `*.presets.json` file and validates each preset against the contract. Each invalid preset is printed as
   `nuib dev: invalid preset: <file>: <JSON path>: <reason>`.
3. Computes the viewer's cache key. If no viewer is cached under that key, it builds one with `xcodebuild` and keeps
   it in `<project>/.nuib/cache/viewer/ios/<key>/Viewer.app`. Otherwise it reuses the cached app and says why it
   reused or rebuilt.
4. Stages a copy of the cached app and puts two things into it: the current `<Name>.framework` and `viewer.json`
   (schema `nuib.viewer/1`). It then signs the copy ad hoc.
5. Installs the copy and pairs it with the dev server (the pairing file, [advanced.md](advanced.md)). It then relaunches
   the app.

On Android the steps are the same, with these differences:

1. It packages the dev AAR for `arm64-v8a` into `<project>/.nuib/viewer/android/artifact` (a local Maven repository).
2. A cache miss renders the template and runs `gradlew :app:assembleDebug`; the APK is kept as
   `<project>/.nuib/cache/viewer/android/<key>/Viewer.apk` with `android.json` (the facade it was built with).
3. Staging copies the cached APK and replaces, from the current AAR, everything that is not compiled into the dex: the
   assets (the embedded content `main.js`, the variant marker) and the native libraries (engine and compiled
   framework), and writes `assets/viewer.json`. It then runs `zipalign -P 16` and `apksigner` with the Android SDK's
   debug key (`$ANDROID_USER_HOME/debug.keystore`, by default `~/.android/debug.keystore`, which Gradle creates on the
   first debug build and signs the viewer's build with; the template has no key of its own), so every staged copy
   installs over the previous one and keeps the pairing. The build-tools come from the newest `$ANDROID_HOME/build-tools/<version>`.
4. It installs with `adb install -r` (a viewer signed with another key is uninstalled first) and pairs it through
   the pairing file: `adb reverse` for a `localhost` URL, `files/dev-server` written with
   `run-as`, then a restart.

The application id is the shared viewer id made valid for Android (`-` becomes `_`).

If the viewer step fails, `nuib dev` prints the error and keeps the dev server running.

Most of the time of a reused viewer is `nuib package`, which is quick when every native layer is cached.

## What triggers a rebuild

The cache key is SHA-256 over these inputs:

- the platform;
- the **engine hash** of the dev variant (native modules, Nitro UI version, the variant's build settings);
- a **hash of the template files** (`viewer/ios` or `viewer/android`, build and user state ignored);
- the **artifact name**;
- the **viewer bundle id**, `dev.nitroui.brownfield.delivery.viewer.<name in lower case>`;
- the **minimum iOS** or the Android **minSdk**.

A change to any of these builds a new viewer.

These changes do **not** rebuild the viewer, because they reach it as data or as the swapped framework at every run:

- contract changes (new surface, new or changed props);
- presets;
- the app's JavaScript;
- the generated facade and the compiled framework.

On iOS the viewer links the artifact's dynamic framework through its resilient Swift interface. So a copied-in
framework with more surfaces lists them, with no `xcodebuild`.

On Android the AAR's classes are dexed into the APK and are not swapped: the generated facade stays the one the viewer
was built with. The viewer does not need it beyond the catalogue's names: every surface opens through a descriptor, and
the list also shows the surfaces of `viewer.json`, marked "not in this build's catalogue" when the build's facade lacks
them. The content and the native libraries are swapped, so such a surface also mounts from the embedded content when
the dev server is not running. `nuib dev` prints when the facade is older than the viewer's build.

## Presets

Put a file named `<Surface>.presets.json` next to the surface source. The file name gives the surface. `nuib dev`
searches the whole project for these files, except `node_modules`, `ios`, `android`, `build`, `dist` and dot
directories.

```json
{
  "presets": [
    { "name": "Ada", "props": { "userName": "Ada" } },
    { "name": "Empty name", "props": { "userName": "" } }
  ]
}
```

Rules:

- `name` must be a non-empty string, unique within its surface.
- `props` is checked against the surface's schema from the contract:
  - required props must be present;
  - types must match;
  - a literal union only takes its members;
  - unknown keys are refused, because the contract is closed;
  - `null` is refused: leave an optional prop out instead.
- A file whose name matches no surface is reported, and so is a file that is not JSON or not shaped as above.

Examples: `examples/surfaces/src/surfaces/Profile.presets.json` and `Counter.presets.json`.

## Code layout

| Where | What |
| --- | --- |
| `src/viewer/index.ts` | `ViewerPlatform`, the interface each platform implements; `openViewer`, the platform-neutral steps; `buildViewerData` |
| `src/viewer/form.ts`, `validate.ts`, `presets.ts`, `cache.ts` | The form model, props validation with JSON paths, presets, and the cache key and rebuild reasons |
| `src/viewer/ios.ts` | The iOS implementation: render, build, stage, open |
| `src/viewer/android.ts` | The Android implementation: render, build, stage, open |
| `viewer/ios/` | The template: `Viewer.xcodeproj`, the SwiftUI app `Viewer/`, the UI tests `ViewerUITests/`, and `scripts/render.ts` |
| `viewer/android/` | The template: a Gradle app (`app/src/main`, Views, no Compose), the instrumented tests `app/src/androidTest`, and `scripts/render.ts` |

The templates contain no project-specific source. On iOS the only generated source is the local package
`ViewerArtifact`. It depends on the artifact's SwiftPM wrapper and exposes `Artifact.catalogue` and
`Artifact.start(policy:)`. On Android it is `app/src/generated/java/dev/nitroui/brownfield/viewer/artifact/Artifact.kt`
(`Artifact.catalogue`, `Artifact.start(application, policy)`), plus `viewer.properties`, which the Gradle files read:
the local repository, the coordinate, the application id and the minSdk.

## Running the viewer's tests

### iOS

```sh
bun packages/nitro-ui-brownfield-cli/viewer/ios/scripts/render.ts <project> <dir>
xcodebuild -project <dir>/Viewer.xcodeproj -scheme Viewer -destination "platform=iOS Simulator,id=<udid>" \
  -derivedDataPath <dd> CODE_SIGNING_ALLOWED=NO test
```

- `ViewerUITests` start the app unpaired (`-NitroBrownfieldDevServer off`).
- `ViewerDevelopmentUITests` need a running dev server and the project's sources. Set
  `TEST_RUNNER_VIEWER_DEV_SERVER=http://localhost:<port>` and `TEST_RUNNER_VIEWER_SOURCE_ROOT=<absolute path of
  <project>/src>`. Without them, these tests are skipped.
- The tests name the surfaces of the project they were written against: `Profile` and `Counter`, which
  `examples/surfaces` has, and `Cart`, `Wizard`, `Crasher` and `KeyboardProbe`, which it does not. The tests that
  name those need a project that registers them.
- `xcodebuild test` puts its products directory on `DYLD_FRAMEWORK_PATH`. So under a test run, the framework in
  DerivedData wins over the one inside the app.

### Android

Never build inside `viewer/android`: render it elsewhere first. Use `assemble` tasks and `adb -s`, so only the chosen
emulator is touched (Gradle's `connected*` tasks run on every connected device).

```sh
bun packages/nitro-ui-brownfield-cli/viewer/android/scripts/render.ts <project> <dir>
<dir>/gradlew -p <dir> :app:assembleDebug :app:assembleDebugAndroidTest
adb -s <serial> install -r <dir>/app/build/outputs/apk/debug/app-debug.apk
adb -s <serial> install -r <dir>/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb -s <serial> shell am instrument -w -e class dev.nitroui.brownfield.viewer.ViewerTest \
  dev.nitroui.brownfield.delivery.viewer.hostui.test/androidx.test.runner.AndroidJUnitRunner
```

- `ViewerTest` (8 tests) runs without a dev server.
- `ViewerDevelopmentTest` (2 tests) needs the project's dev server (`nuib dev --port 8091` in the project, then `adb -s <serial> reverse tcp:8091 tcp:8091`), the arguments `-e devServer http://localhost:8091 -e
  sourceEdits true`, and a helper on the computer, not part of this repository, that applies the source edits the tests ask for in
  logcat (`NitroUIBrownfieldEdit: apply <name>`) and restores the files.
- The form test gives Profile every admitted kind through `ViewerData.override` (the iOS tests use `NUIB_VIEWER_DATA`).
