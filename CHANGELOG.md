# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

Nitro UI Brownfield is built on Nitro UI and applies patches to its published packages. Each release of this project states the exact Nitro UI version it supports, and only that version.

## Unreleased

- The supported Nitro UI version moves from 0.3.0 to 0.6.1, exactly. The patch set is ported to the 0.6.1 npm tarballs: the same five packages (`nitro-ui-bundler`, `nitro-ui-dev`, `nitro-ui-navigation`, `nitro-ui-renderer`, `nitro-ui-runtime`), and no other Nitro UI package is touched. The published 0.1.1 keeps supporting 0.3.0 only.
- To move a React project: run `nuib patches undo` with the version you have, move every `nitro-ui-*` package and both Nitro UI Brownfield packages to the new versions with `bun add --exact`, then run `nuib patches install` and `nitro-ui prepare --clean`, and package again. An artifact packaged on 0.3.0 and one packaged on 0.6.1 are different binaries; the native app takes the new one as a new version.
- Changes in Nitro UI 0.6.1 that surfaces written for 0.3.0 can meet: `createListDataSource` is gone, create the source with `new ListDataSource()`; the `scaleZ` style is gone; `Linking` moved out of the core packages into the `nitro-links` package, which the project now lists as a dependency.
- Android: Nitro UI 0.6.1 sets some Nitro modules up from `NitroActivity.onCreate`, which an app that embeds surfaces in its own Activity never runs. The library now does that setup itself when the runtime is configured, with the application context, for the modules it knows: `nitro-links` (`Linking.openURL`, run on a device) and `nitro-mmkv` (set up by the same generated code, not yet run on a device). The native app does nothing for it. It applies to a packaged artifact and to a build that compiles the library from source. For a module the library does not know, `nuib package` and the Gradle build print a `WARNING` line that names the module.
- iOS: `nuib package` links the project's own Nitro modules into the XCFramework and registers their hybrid classes when the binary loads. Before, only the library's own module was linked, so a call into another Nitro module from a packaged surface failed with `HybridClass "<name>" is not registered`. With Nitro UI 0.6.1 that includes `Linking`, which now lives in `nitro-links`.
- iOS: a surface that reads the keyboard inset (`useKeyboardInset`) no longer moves or squeezes the native views around an embedded block. UIKit ties the bottom of the view that owns a keyboard layout guide to the keyboard's top edge, and Nitro UI read that guide on the surface's root view; with a block near the bottom of a screen, the native views under it were squeezed to no height. The renderer patch moves the guide to a view of its own, the fix proposed upstream in [margelo/nitro-ui#1170](https://github.com/margelo/nitro-ui/issues/1170).
- iOS: an open surface follows the app's window when it switches between light and dark, so `useColorScheme()` updates while the surface is on screen. Nitro UI hears of the change only through its own window class, which an app that shows surfaces does not use; the library now tells it when the window of a host changes its interface style.
- `nuib package` counts the patch files of the project's `patchedDependencies` in the engine cache key. Before, a patch that changed while the package version stayed the same reused the engine built from the old sources.
- Android: `nuib package` no longer fails with `Cannot copy zip entry ... package-info.class` in `:aar:mergeClasses` after a Release build of the project's own Android app (`nitro-ui android`). Both builds use the build tree `.nitro/android/runtime-build`, and the app build left one class of the library in it. The packaging build now takes the library's classes from the library's module only.
- Docs: how to show an image that ships inside the native app while bundled images are not packaged on iOS, and the iOS packaging error now names it; what a project that only provides surfaces keeps from the `create-nitro-ui` starter; and the host behaviour that had to be inferred: back with a stack inside a surface, the fallback view, what `booting(stage)` means and when listeners run, and that the view tree under a host is not API.
- `nuib package` keeps the bundler's source map of the packaged bytecode, which names the original source files, when the map belongs to that bytecode. Otherwise it writes the map of `main.js`, as before.
- `nuib package`, `dev`, `link` and `unlink` start themselves again on Bun when Node started them, so `bun run nuib package` works. They stop with `Bun is required` only when `bun` is not on the `PATH`.
- `nuib patches verify` and `status` run in a workspace member now say to run with `--app <root>`, like `install` does. Before, they reported the patched packages as not installed and suggested `bun add`, because Bun keeps a member's packages in the root `node_modules`. `verify` exits 1 there; `status` still exits 0.
- The library asks the JavaScript engine to collect garbage when the system warns about memory: on iOS on the memory warning notification, on Android on `onTrimMemory` at `TRIM_MEMORY_RUNNING_LOW` or above and on `onLowMemory`. It does so only while a runtime exists. On Android this includes each time the app's interface goes out of sight (`TRIM_MEMORY_UI_HIDDEN`). A host no longer has to forward the warning to `BrownfieldRuntime.handleMemoryPressure()`; one that still does gets a second, harmless collection.
- New subpath `nitro-ui-brownfield/internal`, for libraries built on this package, not for apps; it may change between versions. It exports `useSurfaceId`, `isSurfaceActive`, `subscribeSurfaceActivity`, `subscribeRuntimeWillDestroy`, `flushSurface` and `flushUnavailableCount`. The root API of `nitro-ui-brownfield` is unchanged.
- The native-JavaScript contract gains `SurfaceRegistry.installObservers`: JavaScript gives native one function for a mounted surface's activity and one that native calls, synchronously, before it destroys the runtime. Both platforms make the second call now, so `subscribeRuntimeWillDestroy` works. Neither platform reports a surface's activity yet, so `isSurfaceActive` reads `true` (its value while native has not reported) and `subscribeSurfaceActivity` listeners are not called.
- `flushSurface(surfaceId, fn)` runs `fn` and commits the React updates it schedules in that surface before it returns. It uses `flushSync` on the renderer's root handle, which the 0.6.1 renderer patch adds. With a renderer that lacks it, `fn` still runs and the call is counted in `flushUnavailableCount()`.

## 0.1.1

- Adds `.github/workflows/release.yml` so a GitHub Release publishes both packages with npm Trusted Publishing (OIDC). No npm token in CI.
- No product changes to the library or CLI beyond the 0.1.0 preview.

## 0.1.0

First preview release of `nitro-ui-brownfield` (the library) and `nitro-ui-brownfield-cli` (the `nuib` command). Supported Nitro UI version: 0.3.0, exactly.

- Embeds React surfaces inside an existing native iOS or Android app. A surface is a React component registered by name with `registerSurface`; the native app opens it as a full screen or as a block inside a native screen.
- `nuib package` builds one binary dependency per platform from a React project: an XCFramework as a Swift package for iOS, an AAR in a local Maven repository for Android, with typed Swift and Kotlin functions generated from each surface's props type. It runs a check for build-machine paths on the result.
- `nuib dev`, `nuib dev ios` and `nuib dev android` run the project live inside the native app. `nuib check` and `nuib publish` check a project and write a versioned local registry.
- `nuib patches install`, `verify`, `status` and `undo` apply, check and remove the Nitro UI 0.3.0 patch set through Bun's `patchedDependencies`. It patches five packages: `nitro-ui-bundler`, `nitro-ui-dev`, `nitro-ui-navigation`, `nitro-ui-renderer` and `nitro-ui-runtime`. The step refuses any other Nitro UI version and writes nothing in that case.
- Manifest format `nuib.manifest/6`.
- Known limits of this preview are listed in `README.md` and `INSTALL.md`.
