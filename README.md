# Nitro UI Brownfield

![Nitro UI Brownfield: React surfaces inside an existing native iOS or Android app](website/public/social-card.png)

Nitro UI Brownfield embeds React surfaces inside an existing native iOS or Android app. The native app keeps every screen and every container; a surface is a React component the app opens by name, as a full screen or as a block inside a native screen.

**Preview, and independent.** This is a preview release, version 0.1.1. It is an independent, third-party library built on the Nitro UI framework by Margelo. It is not made, sponsored, reviewed or endorsed by Margelo or the Nitro UI team. "Nitro UI" and "Margelo" are used only to say what this library works with.

The published version, 0.1.1, supports Nitro UI 0.3.0, exactly. Versions after 0.1.1 support Nitro UI 0.6.1, exactly; the commands below move to it with the next release. To work, it patches five Nitro UI packages inside your project. Read [What this library patches in Nitro UI, and why](#what-this-library-patches-in-nitro-ui-and-why) before you adopt it.

## Showcase app

[`examples/showcase`](examples/showcase) is a trail guide with native screens on iOS and Android that hosts React
surfaces: a native list next to a Nitro UI list with live frame and memory readouts, charts of what it measures, and
a surface embedded, pushed, in a sheet and driven by native controls. It builds on the published npm packages.

<img src="examples/showcase/readme-images/ios-compare.png" width="240" alt="The showcase's Compare screen on iOS: a native list next to a Nitro UI list">

## What you need

- An Apple silicon Mac with Xcode 27 for iOS, and Bun.
- Building for iOS (`nuib package` for iOS, `nuib dev ios`, `nuib link` for iOS) needs that Mac and stops with one line on any other system. `nuib check`, `nuib patches` and `nuib publish` use no macOS tool, so they are expected to run on Linux too. Packaging for Android on Linux x64 is expected to work (the Hermes compilers ship for macOS arm64 and Linux x64) but was not verified.
- For Android: JDK 17 or newer (the clean install test ran with 21), the Android SDK (platform 36), the NDK and CMake versions the requirements page names, and an `arm64-v8a` emulator or device.
- A React project on Nitro UI 0.3.0 (the steps below create one).

The exact toolchain matrix is on the [requirements page](https://nuib.gamitolab.com/start/requirements/). The native team that only consumes the finished artifact needs no Bun, JavaScript or NDK.

## Install in an existing native app

You do this in two places: a React project that you package, and your native app that consumes the result. [INSTALL.md](INSTALL.md) is the same procedure with a check after every step and the error messages you can hit. The steps here are the short form.

### 1. Create the React project at Nitro UI 0.3.0

The starter pins every Nitro UI package to its own version, so create it at exactly 0.3.0:

```sh
bunx create-nitro-ui@0.3.0 Surfaces --no-install
cd Surfaces
```

If you already have a Nitro UI project, move every `nitro-ui-*` package in it to exactly 0.3.0. The patch step refuses the project unless each of the five patched packages is installed, and only at 0.3.0: a missing package, a copy at another version, or two installed versions are all refused. A `nitro-ui-*` package left at an older version, such as `nitro-ui-core`, `nitro-ui-glass` or `nitro-ui-cli`, usually pulls such a copy; the refusal then names it and gives one command that moves it too.

### 2. Add the two packages, at exact versions

```sh
bun add --exact nitro-ui-brownfield@0.1.1
bun add --exact --dev nitro-ui-brownfield-cli@0.1.1
```

`nitro-ui-brownfield` is the library (`registerSurface`). `nitro-ui-brownfield-cli` gives you the `nuib` command.

### 3. Apply the Nitro UI patches

```sh
bunx --bun nuib patches install
bunx nitro-ui prepare --clean
```

`patches install` checks that the five patched packages are at 0.3.0 (it writes nothing otherwise), copies the patch files into `patches/nuib/`, adds one `patchedDependencies` entry per package to `package.json`, runs `bun install` and verifies the patched files. `bunx --bun nuib patches verify` re-checks later. Commit `package.json`, `bun.lock` and `patches/nuib/` so a teammate's plain `bun install` gives the same result.

### 4. Declare a surface

In `package.json`, add the `brownfield` key (this sets what the native app imports):

```json
"brownfield": {
  "name": "HostUI",
  "version": "0.1.0",
  "ios": { "minimum": "16.0" },
  "android": { "minSdk": 26, "group": "com.example", "artifact": "host-ui" }
}
```

Replace `src/index.tsx` with the registration, and add the surface next to it. This is the project in [`examples/surfaces`](examples/surfaces), reduced to one surface:

```tsx
// src/index.tsx
import { registerSurface } from 'nitro-ui-brownfield'
import { Profile, type ProfileProps } from './Profile'

registerSurface<ProfileProps>('Profile', Profile)
```

```tsx
// src/Profile.tsx
import type { ReactElement } from 'react'
import { Text, View } from 'nitro-ui-renderer'

export interface ProfileProps {
  userName: string
}

const layout = { flex: 1, padding: 24 }

export function Profile(props: ProfileProps): ReactElement {
  return (
    <View layout={layout}>
      <Text fontSize={26} fontWeight="bold">{`Profile of ${props.userName}`}</Text>
    </View>
  )
}
```

The props type is the contract: `nuib package` generates the native functions from it.

Check it with `bun run typecheck`; no output means no errors.

### 5. Package it

```sh
bunx --bun nuib package --platform ios       # an XCFramework, as a Swift package
bunx --bun nuib package --platform android   # an AAR, in a local Maven repository
```

The first run takes several minutes, because it compiles the native engine. The result is in `.nuib/out`:

```
.nuib/out/ios/HostUI/                    Package.swift and HostUI.xcframework
.nuib/out/android/maven/                 a file:// Maven repository with the AAR and its POM
```

The last step of `nuib package` scans the binaries for build-machine paths and fails the release variant if it finds one.

### 6. Consume the artifact in the native app

**iOS.** In Xcode, Add Package Dependencies, Add Local, choose `.nuib/out/ios/HostUI`, and link the product `HostUI`. The framework is dynamic and Xcode embeds it. There is no C++ setting, search path or script phase. The binary has arm64 slices only.

**Android.** Add the local Maven repository and the dependency, and restrict the ABI to the one the AAR carries:

```kotlin
// settings.gradle.kts, in dependencyResolutionManagement.repositories
maven { url = uri("<path to Surfaces>/.nuib/out/android/maven") }

// app/build.gradle.kts
android { defaultConfig { ndk { abiFilters += "arm64-v8a" } } }
dependencies { implementation("com.example:host-ui:0.1.0") }
```

### 7. Open the surface from native code

The module you import is the artifact's name, `HostUI` here. It holds the base API and the functions generated from your props types. (`NitroBrownfield` is the name of the base module when an app builds the library from source instead of consuming an artifact.)

```swift
// AppDelegate.swift: start the runtime once
import HostUI
import UIKit

func application(_ application: UIApplication,
                 didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
  HostUI.start(policy: .lazy)
  return true
}

// anywhere: push the surface on the app's own navigation stack
navigationController?.pushViewController(Profile.viewController(userName: "Ada"), animated: true)
```

```kotlin
// Application.onCreate(): start the runtime once
import com.example.hostui.HostUI
import nitroui.brownfield.BootPolicy

HostUI.start(this, BootPolicy.LAZY)

// anywhere: push the surface on the app's own Fragment back stack
supportFragmentManager.beginTransaction()
  .replace(R.id.content, Profile.fragment(userName = "Ada"))
  .addToBackStack(null)
  .commit()
```

Run the app. You should see "Profile of Ada". The two complete sample apps are in [`examples/ios`](examples/ios) and [`examples/android`](examples/android).

### Development flow

With `brownfield.hosts` pointing at your native projects (`"hosts": { "ios": "../ios-app", "android": "../android-app" }`):

```sh
bunx --bun nuib dev              # start the dev server
bunx --bun nuib dev ios          # build and open the iOS host with the project live in it
bunx --bun nuib dev android      # the same on the running Android emulator
```

Save a file and the change appears; `q` ends it and points the host back at its normal dependency.

### Where the native binaries come from

You build them. The library's native code ships as source inside the npm package, and `nuib package` compiles it together with your surfaces into one XCFramework and one AAR for your app. This project publishes no prebuilt binaries: a release is a tag with notes. How you hand the two artifacts to a native team (a shared directory, your own Maven repository, `nuib publish`) is up to you.

## What this library patches in Nitro UI, and why

Nitro UI 0.3.0 lacks two things this library needs: several hosts and Activities with React alive in one Android process, and a way to close a root and release it. So the library does not run on stock Nitro UI. `nuib patches install` applies patch files to five Nitro UI 0.3.0 packages inside your own `node_modules`, through Bun's `patchedDependencies`. The other nine Nitro UI packages are not touched.

- **Your whole app runs the patched code.** The patches change the copies of those five packages that your app uses, not only the surfaces this library mounts.
- **One version.** Nitro UI 0.3.0 exactly. Any other version is refused, not tried, and nothing is written.
- **Bun only.** The patch step refuses a project that has another package manager's lockfile and no `bun.lock`.
- **Mostly Android.** The several-hosts changes are in `nitro-ui-renderer`, `nitro-ui-navigation`, `nitro-ui-runtime` and `nitro-ui-dev` (Android). The root handle, root release and synchronous first render are in the shared JavaScript of `nitro-ui-renderer`. `nitro-ui-bundler` (development only) changes the dev client inside your app: when the host names its app and device (`globalThis.__nitroUIDevIdentity`), the client adds them to the dev server socket URL (`/hmr?platform=…&app=…&device=…`); without them the URL stays as before. It also changes what the dev server terminal prints: the apps and devices connected to it.
- **You can read them.** The patch files are in [`packages/nitro-ui-brownfield-cli/src/patches/set`](packages/nitro-ui-brownfield-cli/src/patches/set), one per package, as plain `git diff` output. `nuib patches install --dry-run` shows what an install would do. `nuib patches undo` removes exactly what `install` added.

Upstream, the discussion of what Nitro UI lacks for this use is [margelo/nitro-ui#726](https://github.com/margelo/nitro-ui/issues/726), "Multiple react roots issues". It is open, and this library makes no promise about whether or when it is resolved. A crash fix, [margelo/nitro-ui#886](https://github.com/margelo/nitro-ui/pull/886), is merged upstream and is in 0.3.0 for Nitro UI's own files; the patch set carries the same fix for `NitroHost.kt`, a file that exists only in the patch. The patch set also carries the change of [margelo/nitro-ui#948](https://github.com/margelo/nitro-ui/pull/948) (the Android development menu in apps with an AppCompat theme), which is open upstream, until a Nitro UI release includes it. The patch files contain lines of Nitro UI source as context, so they are distributed under the Nitro UI license: see [NOTICE](NOTICE).

## Known limits

All of these are known and left as they are in this preview. The full entries (what you see, when, what to do) are in [INSTALL.md](INSTALL.md#known-limits).

- Android: with several Activities showing React at once, `nitro-ui-glass` gets the context of the host attached last.
- Android: a tab bar created under one host and shown in another Activity keeps the first host's theme; a screen shown only in a modal sheet gets no Activity notifications.
- Android: `Keyboard.dismiss()` called while the keyboard is already closing resolves at once.
- Android: the preview of the predictive back gesture shows only if your app opts in with `android:enableOnBackInvokedCallback="true"` in its manifest.
- The patch step hashes only the files the patches touch, and it does not build native code: run `nitro-ui prepare --clean` after `install` and `undo`.
- Android artifacts carry `arm64-v8a` libraries only, iOS artifacts arm64 slices only, and iOS packaging needs an Apple silicon Mac. Android packaging on Linux was not verified.
- On iOS, `nuib package` stops with an error when the project has bundled images; Android packages them.
- The patch step was exercised with Bun 1.4.5 on macOS arm64 only. The JavaScript test suites also run on Linux in CI. Nothing was verified on a physical device or on Windows, no project was packaged on Linux, and nothing was verified with npm, pnpm or Yarn.

## Not in this preview

- SwiftUI and Compose wrappers are not part of it.
- Contracts in the packaged artifact. The contract library, `nitro-ui-brownfield-contract`, gives typed calls and values in both directions between React and the native app, but today it runs only in a native app that builds Nitro UI and this library from source; compiling contracts into the binary `nuib package` builds is coming. See [Contracts: overview](https://nuib.gamitolab.com/communication/overview/).
- Navigation between React and native screens.

## Repository layout

| Path | What it is |
| --- | --- |
| `packages/nitro-ui-brownfield` | The library: Swift facade, Kotlin, Nitro bindings, the JavaScript surface registry |
| `packages/nitro-ui-brownfield-cli` | The `nuib` command, the Nitro UI patch set and the viewer apps |
| `packages/nitro-ui-brownfield-contract` | The contract library: the `nitro-ui-contract` generator, the React side and the Swift and Kotlin runtimes |
| `examples/surfaces` | The React project both example apps consume |
| `examples/ios`, `examples/android` | An existing UIKit app and an existing Views app that consume it |
| `examples/showcase` | A larger app on the published packages: native and Nitro UI lists side by side, measured |
| `examples/contract-ios`, `examples/contract-android` | Contract examples: a UIKit app and a Views app, built from source, that call React and are called by it through typed contracts |
| `website` | The documentation site |
| `scripts` | The local registry rig and the names check |

## Contributing and license

See [CONTRIBUTING.md](CONTRIBUTING.md) and [CHANGELOG.md](CHANGELOG.md). Report problems at [the issue tracker](https://github.com/gamitolab/nitro-ui-brownfield/issues). The code is MIT licensed ([LICENSE](LICENSE)), copyright 2026 Manuel López. What derives from Nitro UI, and its license, are in [NOTICE](NOTICE).
