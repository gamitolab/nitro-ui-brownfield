# Nitro UI Brownfield

Renders Nitro UI surfaces inside an existing native iOS or Android app. The native app owns every container;
JavaScript registers components by name and renders them into the controllers and views native hands over.

**Preview, and independent.** This is a preview release, version 0.1.1. It is an independent, third-party library built on the Nitro UI framework by Margelo. It is not made, sponsored, reviewed or endorsed by Margelo or the Nitro UI team. "Nitro UI" and "Margelo" are used only to say what this library works with.

```ts
import { registerSurface } from 'nitro-ui-brownfield'

registerSurface('PointsHistory', PointsHistory)
```

This package is the library. The tool that packages a React project as one binary dependency per platform, generates
its typed facade, links it into an app, runs the viewer and publishes it is `nuib`, in
[`nitro-ui-brownfield-cli`](../nitro-ui-brownfield-cli/README.md). A native team integrating for the first time
starts at [its native integration page](../nitro-ui-brownfield-cli/docs/native-integration.md).

## JavaScript

- `src/`: the JavaScript API (`registerSurface`, the surface registry, descriptor validation and the mount, update and
  unmount handlers).
- `src/specs/SurfaceRegistry.nitro.ts`: the native-JavaScript contract (the surface handlers, the observers of surface
  activity and of the runtime's teardown, and the ready and failure reports); `nitrogen/generated/` holds the Swift,
  Kotlin and C++ bindings Nitrogen generates from it (never edited by hand).
- The package is discovered as an app module through `nitro.json` by `nitro-ui prepare`.
- `nitro-ui-brownfield/internal` (`src/internal.ts`): for libraries built on this package, not for apps; it may change
  between versions.

## iOS: a public facade over an unpublished core

- `facade/`: the public API, module `NitroBrownfield` (`BrownfieldRuntime`, `SurfaceDescriptor`,
  `SurfaceViewController`, `SurfaceHostView`, the states and reports, `SurfaceActivity` and the
  `BrownfieldRuntimeListener` of the runtime's lifecycle). Pure Swift, no C++ interop, built with library
  evolution, so its `.swiftinterface` is the whole contract an app compiles against. It declares the `Engine`
  protocol (`package` access) and finds the engine at run time (`nuib_make_engine`); it never imports the core.
- `ios/`: the core, module `NitroBrownfieldCore`, unpublished. It implements `Engine` over Nitro UI (`EngineImpl.swift`)
  and the generated spec (`HybridSurfaceRegistry.swift`), with C++ interop, and imports the facade.
- `Package.swift` builds both from source for apps that build the library themselves. A packaged artifact
  (`nuib package`) is one dynamic XCFramework holding facade, core, engine and the project's content, and its public
  module is named after the artifact (`brownfield.name`) instead of `NitroBrownfield`.

## Android: one Gradle module, one public package

- `android/library/`: the library's own Gradle module (`:nitro-ui-brownfield`), so Kotlin `internal` is a real
  boundary.
- `nitroui.brownfield` (`android/src/main/java/nitroui/brownfield/`): the public API (`BrownfieldRuntime`,
  `SurfaceDescriptor`, `SurfaceFragment`, `SurfaceHostView`, the states). `com.margelo.nitro.brownfield` holds the
  implementation of the generated spec; it and the Nitrogen bindings are internal or `@RestrictTo(LIBRARY)`.
- `android/packaging/`: the Gradle build that turns one React project into one AAR (the library, its natives per ABI,
  the bytecode as `assets/main.js`, and `assets/nitro-ui-brownfield/variant`), with a POM that lists AndroidX and
  Cronet but not fbjni, which is inside the AAR.

A surface mounts only after its container has a non-empty layout. A `SurfaceFragment` or `SurfaceHostView` inside a
dialog whose window wraps its content gets no size, so it stays `mounting`, reads as active and logs nothing; give
the dialog window (or the container) an exact size, for example `dialog.window?.setLayout(MATCH_PARENT, height)`.

## Development loading

Loading from a dev server, Fast Refresh, reload and the developer menu are compiled only into development builds of
the library: Debug source builds and the `dev` variant of a packaged artifact.

- iOS: `ios/Development.swift`, `ios/DevelopmentSource.swift`, `ios/DevelopmentProbe.swift` and
  `ios/DevelopmentOverlay.swift`, compiled under the Swift condition `DEBUG`.
- Android: `android/src/development/` (`nitroui.brownfield.development`), added only to development builds.

At `BrownfieldRuntime.configure`, a development build looks for a dev server in this order; the first one that holds
a value wins:

1. iOS only: the launch argument `-NitroBrownfieldDevServer <url>` (UI tests, Xcode schemes).
2. The pairing file, written from outside the app (the advanced flow): iOS
   `Library/Application Support/nitro-ui-brownfield/dev-server`, Android `files/dev-server`.
3. The URL `nuib package --variant dev` recorded in the artifact (`http://localhost:<dev.port>`): iOS, the key
   `NitroUIBrownfieldDevServerURL` in the framework's `Info.plist`; Android, the asset `assets/nitro-ui-brownfield/dev-server`.
   A source build has no artifact, so it records nothing.

`off` in the launch argument or the pairing file means no server, whatever comes after it; an empty value falls
through to the next source. With no server, the app's own bundle boots at once, with no network access.

With a server, the library first sends it one short request, bounded to 2 s in total. When the server answers,
it loads the server's scripts as before (Fast Refresh and the indicator follow). When it does not, the app's own
bundle boots at once and a notice names the server tried and the cause, with Retry and Dismiss. So a `dev` build
launched without a running dev server starts from its embedded content without a visible wait.

The library starts the dev client's first line with a statement of its own that names the app and device; the dev
server's terminal lists connected apps with it.

A release build, in every configuration of the app (Debug included), reads none of these and never contacts a
server. `BrownfieldRuntime.configure` may be called again; a later call replaces the configuration and reboots a
runtime that already booted.

## Packaging scripts and leak barriers

`nuib package` drives these; they also run on their own.

| Script | What it does |
| --- | --- |
| `scripts/ios/binary-package.swift` | the SwiftPM manifest of the staging package `nuib package` builds the XCFramework from (facade named after the artifact, export list, variant) |
| `scripts/package-ios.sh` | the standalone iOS packaging, whose steps `nuib package` folds in with its caches |
| `scripts/package-android.sh` | builds the AAR (release or dev) and publishes it with its POM to a local Maven repository; it fails on a missing native library for an ABI, missing bytecode, fbjni in the POM, development classes in a release AAR (or none in a dev one), a wrong variant asset, an API change or a leak |
| `scripts/check-facade-interface.sh` | iOS leak barrier: refuses a facade interface that names the engine (margelo, NitroModules, NitroUI, renderer, runtime, core or generated types), switches C++ interop on, imports a module outside an allowlist of system modules, or an XCFramework that publishes a binary `.swiftmodule`; `scripts/test-check-facade-interface.sh` runs it against controls that must fail |
| `scripts/android/api-dump.sh`, `scripts/android/check-api-leaks.sh` | Android leak barrier: dumps the public API of `classes.jar` and refuses engine types outside `scripts/android/api-leak-allowlist.txt` (the generated facade has its own, empty, `generated-api-allowlist.txt`); `android/library/api/nitro-ui-brownfield.api` is the reviewed dump the build must match; `scripts/android/test-barrier.sh` runs the controls |

## Tests

`bun test` in this directory runs the JavaScript tests. The native behaviour is tested by the example apps'
UI and instrumented tests (`examples/ios`, `examples/android`).
