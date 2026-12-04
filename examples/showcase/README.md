# Showcase

A small trail guide with native screens (UIKit on iOS, Android Views on Android) that hosts React surfaces rendered
by Nitro UI, and measures them. It puts a native list and a Nitro UI list side by side, draws charts of frame
intervals, memory across mount cycles and time to first frame, and shows the ways a host can hold a surface:
embedded, pushed, in a sheet, two at once, and next to the keyboard.

| Home (iOS) | Compare (iOS) | Compare (Android) | A block inside a native screen (iOS) | Native drives React (Android) |
| --- | --- | --- | --- | --- |
| <img src="readme-images/ios-home.png" width="180" alt="Home: a native screen with the React TrailCard inside it"> | <img src="readme-images/ios-compare.png" width="180" alt="Compare: the native list next to the Nitro UI list, linked"> | <img src="readme-images/android-compare.png" width="180" alt="Compare on Android"> | <img src="readme-images/ios-embedded.png" width="180" alt="A React card embedded between native views"> | <img src="readme-images/android-drives.png" width="180" alt="Native controls changing a React list through updateProps"> |

The screenshots come from a simulator and an emulator with Release builds, so their numbers carry the **Not
representative** stamp; see [Reading the numbers](#reading-the-numbers).

It consumes the published npm packages, as an app outside this repository would, not the sources in
[`packages/`](../../packages):

| Package | Version |
| --- | --- |
| `nitro-ui-brownfield` | 0.1.1 |
| `nitro-ui-brownfield-cli` | 0.1.1 |
| `nitro-ui-cli`, `nitro-ui-core`, `nitro-ui-glass`, `nitro-ui-navigation`, `nitro-ui-renderer` | 0.3.0 |
| `react` | 19.3.0 |

Nitro UI Brownfield is an independent, third-party library built on Nitro UI; this app is not made or endorsed by the
authors of Nitro UI.

## What is where

| Directory | Contents |
| --- | --- |
| `surfaces/` | The React project. Six surfaces (`TrailList`, `TrailCard`, `TrailDetail`, `TrailNotes`, `TrailPlanner`, `TrailSaved`); `nuib package` turns it into `ShowcaseUI`, a Swift package for iOS and a Maven artifact for Android. |
| `surfaces/patches/nuib/` | The Nitro UI 0.3.0 patch set, as `nuib patches install` writes it. `bun install` applies it. |
| `ios/` | The UIKit host. `project.yml` is its [XcodeGen](https://github.com/yonaskolb/XcodeGen) spec; the committed `Showcase.xcodeproj` is generated from it. `Instruments/` holds the measurement maths as a Swift package. |
| `android/` | The Android Views host (Gradle). `instruments/` holds the measurement maths as a JVM module. |
| `shared/` | The Trails data set, the ten trail images and the test fixtures both platforms read. |

## Build and run

You need what the [requirements page](https://nuib.gamitolab.com/start/requirements/) lists: Bun, Xcode for iOS, and
for Android a JDK, the Android SDK and the exact NDK version it names. This example was last built with Bun 1.4.5,
Xcode 27.2 and JDK 17.

**1. Install and package the surfaces.**

```sh
cd examples/showcase/surfaces
bun install                                  # installs the packages above and applies the patch set
bunx --bun nuib patches verify               # optional: checks the patched packages
bunx --bun nuib package --platform ios       # writes .nuib/out/ios/ShowcaseUI
bunx --bun nuib package --platform android   # writes .nuib/out/android/maven
```

**You should see** `nuib patches: the Nitro UI 0.3.0 patches are installed and verified.` after the check, and each
`nuib package` ends with the path it wrote. `app.json` points `nitro-ui prepare` at the two host projects, so the React
project needs no native project of its own.

**2. Run the iOS host.** Open `ios/Showcase.xcodeproj` in Xcode and run the `Showcase` scheme on a simulator, or build
from the command line:

```sh
cd examples/showcase/ios
xcodebuild -project Showcase.xcodeproj -scheme Showcase -configuration Release \
  -destination "generic/platform=iOS Simulator" -derivedDataPath build/dd ARCHS=arm64 build
```

`ARCHS=arm64` is needed for a simulator build that is not tied to one simulator: the packaged framework has an arm64
simulator slice only.

To run on a device, choose your own team under Signing & Capabilities; nothing in the project names one.

**3. Run the Android host.**

```sh
cd examples/showcase/android
./gradlew :app:installRelease    # or :app:assembleDebug; the release build is signed with the debug key
```

**4. Run the tests of the measurement maths** (no simulator or emulator needed):

```sh
cd examples/showcase/ios/Instruments && swift test
cd examples/showcase/android && ./gradlew :instruments:test
```

## Reading the numbers

"About these numbers" in the app says how each number is measured and what it is not. Every result carries the
conditions it was taken under, and a result from a Debug build, a simulator or an emulator is stamped
**Not representative**: use a Release build on a physical device for numbers worth comparing. Memory is always for the
whole process, never for one side.

Linked scroll on Compare finds the list's scroll view inside the surface by walking the native view tree. Nitro UI has
no API for that, so the app says when the lookup fails and the lists then scroll on their own.

## The trail images

The ten images in `shared/images` are generated by [`shared/make_images.py`](shared/make_images.py) (Python standard
library only, no downloads) and are part of this repository. Both host apps ship them as native resources (iOS main
bundle, Android `res/drawable-nodpi`), and the React side loads them by resource name with
`new ImageLoader(async () => ({ resourceName }))`: `nuib package` does not package images imported from JavaScript on
iOS. Each photo is decoded once with `loader.loadImage()` and the views get the decoded `Image`, so a row's photo
appears with its text; see `trailImage` in [`surfaces/src/data/trails.ts`](surfaces/src/data/trails.ts).
