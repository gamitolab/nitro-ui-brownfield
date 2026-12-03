# Integrating a Nitro UI artifact into a native app

For a native iOS or Android team integrating for the first time. The React team gives you one artifact per platform,
built by `nuib package` and published by `nuib publish`. Its name (`brownfield.name`) is the module you import and the
entry type you call; the examples below use an artifact named `ShopReact` with the surfaces `PointsHistory` and
`Wizard`, exactly as generated in [`test/golden/`](../test/golden/).

The artifact holds everything: the engine, the React project's content and a typed Swift and Kotlin facade, one type
per surface. You add one dependency and call generated functions; you never touch JavaScript, C++ or a bundler.

## 1. Add the dependency

**iOS (SwiftPM).** Add the published `swiftpm` directory (`<registry>/ShopReact/<version>/swiftpm`), or
`<project>/.nuib/out/ios/ShopReact` during development, as a local package (Xcode: Add Package Dependencies → Add
Local, or `.package(path:)`), and link the product `ShopReact`. Xcode embeds the dynamic framework itself: no C++
setting, no search path, no script phase.

**Android (Maven).** Add the registry's Maven directory and the coordinate, and restrict the ABIs:

```kotlin
// settings.gradle.kts
dependencyResolutionManagement { repositories { google(); mavenCentral(); maven { url = uri("<registry>/maven") } } }

// app/build.gradle.kts
android {
  defaultConfig {
    // The AAR's own native libraries are arm64-v8a only; Cronet, from its POM, brings other ABIs. Without this
    // filter a device whose primary ABI is another one crashes with UnsatisfiedLinkError at the first configure.
    ndk { abiFilters += "arm64-v8a" }
  }
}
dependencies { implementation("<group>:<artifact>:<version>") }
```

The generated facade is in package `<group>.<name in lower case>` (`com.example.shopreact`); the base API in
`nitroui.brownfield`.

## 2. Start the runtime once, early

```swift
import ShopReact

// application(_:didFinishLaunchingWithOptions:)
ShopReact.start(policy: .lazy)   // .eager boots now; .lazy boots when the first surface opens
```

```kotlin
import com.example.shopreact.ShopReact
import nitroui.brownfield.BootPolicy

class App : Application() {
  override fun onCreate() {
    super.onCreate()
    ShopReact.start(this, BootPolicy.LAZY)   // in onCreate: before Android restores a SurfaceFragment (section 6)
  }
}
```

`start` boots with the content packaged in the artifact. A surface opened before `start` waits in `mounting` and
continues when it runs. Calling it (or `BrownfieldRuntime.configure`) again replaces the configuration and reboots a
runtime that already booted; open surfaces remount.

## 3. Open a surface with its generated type

Each surface is a type with its props as typed parameters. Optional props have default values; literal unions are
enums; nested objects are value types; numbers are `Double`.

```swift
// Full screen
let screen = PointsHistory.viewController(userId: "42", filter: .lastMonth, compact: false)
navigationController?.pushViewController(screen, animated: true)

// Embedded in your layout (opens when it enters a window)
let block = PointsHistory.view(userId: "42", compact: true)
stackView.addArrangedSubview(block)
```

```kotlin
// Full screen
supportFragmentManager.beginTransaction()
  .replace(R.id.content, PointsHistory.fragment(userId = "42", filter = PointsHistory.Filter.LAST_MONTH, compact = false))
  .addToBackStack(null)
  .commit()

// Embedded in your layout
val block = PointsHistory.view(context, userId = "42", compact = true)
container.addView(block)
```

`ShopReact.surfaces` lists every surface (`ShopReact.Surface`); `PointsHistory.descriptor(...)` builds the descriptor
without a host, and `PointsHistory.name` / `PointsHistory.NAME` is the registered name.

## 4. Update props

```swift
try screen.updateProps(PointsHistory.props(userId: "42", filter: .all, compact: true))
```

```kotlin
block.updateProps(PointsHistory.props(userId = "42", filter = PointsHistory.Filter.ALL, compact = true))
```

The update is validated at once: props over 16 KB or a number that is not finite throw (`SurfaceDescriptorError` on
iOS, `IllegalArgumentException` on Android) and the surface keeps its state. A closed surface ignores updates; a
failed one keeps valid props for its next `retry()`.

## 5. Handle a failure

A host reports its state (`described`, `mounting`, `live`, `failed`, `closed`, `suspended`) to its delegate or
listener. A failure carries a cause: `bundleMissing`, `fingerprintMismatch`, `evaluationError`,
`surfaceNotRegistered`, `renderException`, `duplicateSurfaceId`. Show your own fallback and decide whether to retry.

```swift
final class PointsScreen: UIViewController, SurfaceHostDelegate {
  func surfaceHost(_ host: any SurfaceHost, didChange state: SurfaceState) {
    if case .failed(let failure) = state {
      log("surface \(host.descriptor.name) failed: \(failure.cause): \(failure.message)")
      // host.retry() mounts again; bound your retries: a broken bundle fails every time.
    }
  }
  func surfaceHost(_ host: any SurfaceHost, didReport timings: SurfaceTimings) {}
}
screen.delegate = pointsScreen
screen.fallbackView = MyErrorView()   // shown while failed; nil leaves the container empty
```

```kotlin
block.listener = object : SurfaceHostListener {
  override fun onSurfaceStateChanged(host: SurfaceHost, state: SurfaceState) {
    if (state is SurfaceState.Failed) Log.w("app", "surface ${host.descriptor.name} failed: ${state.failure.cause}: ${state.failure.message}")
  }
}
block.fallbackViewFactory = { context, failure -> MyErrorView(context, failure) }
```

Commands issued from these callbacks (`retry()`, `close()`, `updateProps`) run on the next main-loop turn, never
inside the transition.

## 6. Restore after process death

A surface is fully described by its descriptor, `{"v":1,"id","name","props"}`, so restoring is reopening it.

- **Android:** nothing to write. A `SurfaceFragment` is restored by the `FragmentManager` and a `SurfaceHostView` saves
  its descriptor in its view state; both remount once the runtime is configured. That is why `start` belongs in
  `Application.onCreate`. Set `BrownfieldRuntime.defaultSurfaceListener` to observe hosts restored before your code
  attaches a listener.
- **iOS:** keep `host.descriptor.encoded()` (a `Data`) in your own state restoration, and reopen with
  `SurfaceViewController(descriptor: try SurfaceDescriptor.decode(data))` or `SurfaceHostView(descriptor:)`. The same
  id and props come back.

## 7. What Debug builds get

The artifact you depend on is the **release** variant, in every configuration of your app, Debug included: the same
binary and the same embedded content. It never reads a pairing and never contacts a server. Development loading
(Fast Refresh, reload, developer menu) exists only in the separate `dev` variant, which `nuib dev ios|android` (or
`nuib link --dev`) puts in your app on this machine, never the registry. While a link is in place, `nuib package
--variant release` and `nuib publish` refuse.

## 8. Develop with the React project live in your app

The React team (or you) configures your app as the host once, in the React project's `package.json`:

```json
"brownfield": {
  "dev": { "port": 8081 },
  "hosts": { "ios": "../native-ios-app", "android": { "path": "../native-android-app", "module": "app" } }
}
```

Then, from the React project, one command per platform:

```sh
nuib dev ios        # build your app with the dev variant, install it on the booted simulator, start the dev server, launch it
nuib dev android    # the same on the running emulator (adb reverse for the port)
```

Your app shows the React surfaces from the dev server; a saved change appears without a rebuild of the app. When the
server does not answer, the app shows its embedded content. `q` or Ctrl-C ends the session and points your app back
at its published dependency: `git status` in your project stays clean, and your next build resolves the published
dependency again. Your project and its build files are not edited: iOS gets a local package override in
`<App>.xcodeproj/project.xcworkspace` for the session (iOS needs a scheme in `hosts.ios` when your project has
several), Android a Gradle init script outside the project.

Before the first run: boot a simulator or start an emulator, and pass `--device` when several run. If your app
declares the artifact by a local path that does not exist yet, run `nuib package --platform ios` once. To see the dev
variant without a server, quit with `q` and open your app from the home screen: it shows its embedded content and a
notice with the server it tried. For timings, the library logs `[brownfield] stage=…` lines: on iOS the dev variant
always, the release variant with the launch argument `-BrownfieldLogging YES`; on Android a debuggable app always,
another after `adb shell setprop log.tag.brownfield DEBUG`. Details:
[First run and common cases](../README.md#first-run-and-common-cases).

Another port or machine, a physical device, or an unpublished **release** build in your app: `nuib link`, `nuib
unlink` and the pairing file, in [docs/advanced.md](advanced.md).

## 9. Symbolicate a crash

The shipped binaries are stripped; each published version carries their symbols beside the artifact
(`symbols/`): a dSYM per iOS slice, the unstripped `.so` per Android ABI, and the source map of the JavaScript
bytecode, tied to the binaries by the UUIDs and build ids in its `manifest.json`. The steps for each kind of frame
are in [docs/publish.md, Symbolicate](publish.md#symbolicate).

## Related pages

- [README](../README.md): every `nuib` command, the generated names, the manifest.
- [docs/publish.md](publish.md): the registry, what `nuib publish` refuses, the size report, symbolication.
- [docs/check.md](check.md): what counts as a breaking change for your app and how versions are proposed.
- [docs/viewer.md](viewer.md): the viewer app `nuib dev ios --viewer` opens.
- [docs/advanced.md](advanced.md): `nuib link`, `nuib unlink` and the pairing file.
