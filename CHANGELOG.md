# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

Nitro UI Brownfield is built on Nitro UI and applies patches to its published packages. Each release of this project states the exact Nitro UI version it supports, and only that version.

## Unreleased

- The library asks the JavaScript engine to collect garbage when the system warns about memory: on iOS on the memory warning notification, on Android on `onTrimMemory` at `TRIM_MEMORY_RUNNING_LOW` or above and on `onLowMemory`. It does so only while a runtime exists. On Android this includes each time the app's interface goes out of sight (`TRIM_MEMORY_UI_HIDDEN`). A host no longer has to forward the warning to `BrownfieldRuntime.handleMemoryPressure()`; one that still does gets a second, harmless collection.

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
