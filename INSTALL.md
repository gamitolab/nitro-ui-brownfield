# Install guide

This is the complete procedure to get a React surface of Nitro UI Brownfield on screen in an existing native app, one platform after the other. Follow it from the top. After each step there is a line that starts with **You should see**; if you do not see it, go to [When a step fails](#when-a-step-fails).

Nitro UI Brownfield is an independent, third-party preview library built on Nitro UI by Margelo. It is not made, sponsored, reviewed or endorsed by Margelo. It supports Nitro UI 0.6.1, exactly, and its install step patches five Nitro UI packages inside your project: read [the patching section of the README](README.md#what-this-library-patches-in-nitro-ui-and-why) first.

Versions in this guide: Nitro UI `0.6.1` and the Nitro UI Brownfield packages of the current release, which support it. Version 0.1.1 supports Nitro UI 0.3.0 only; to move a project from it, read [CHANGELOG.md](CHANGELOG.md).

## 0. Check your machine

You need Bun for everything, and an Apple silicon Mac with Xcode for iOS: building for iOS stops with one line on any other system. `nuib check`, `nuib patches` and `nuib publish` use no macOS tool, so they are expected to run on Linux too. Packaging for Android on Linux x64 is expected to work but was not verified. JDK, the Android SDK, the NDK and CMake are for Android only.

```sh
bun --version              # 1.4.4 is the version Nitro UI's CI runs; the patch step was exercised on 1.4.5
xcodebuild -version        # Xcode 27 (iOS only)
swift --version            # must support Swift tools version 6.4 (iOS only)
java -version              # 17 (Android only)
python3 --version          # Python 3 (Android only)
ninja --version            # Ninja (Android only)
```

For the Android SDK, check that `ANDROID_HOME` points at it and that these packages are installed:

```sh
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --list_installed   # platforms;android-36, ndk;29.0.14206865, cmake;3.22.1
```

Android needs a running `arm64-v8a` emulator or device (`adb devices`). iOS needs an arm64 simulator. The full toolchain matrix is on the [requirements page](https://nuib.gamitolab.com/start/requirements/).

**You should see** each tool print a version that matches the comment.

## 1. Create the React project at Nitro UI 0.6.1

```sh
bunx create-nitro-ui@0.6.1 Surfaces --no-install
cd Surfaces
```

The name must be letters and digits, starting with a letter, and the directory must be empty. The starter writes every `nitro-ui-*` package into `package.json` at the starter's own version, `0.6.1`, with no range.

**You should see** `Created Surfaces.` and, in `package.json`, every `nitro-ui-*` package and `nitro-links` at `"0.6.1"`.

If you use an existing Nitro UI project instead, move every `nitro-ui-*` package in it to exactly `0.6.1` first, for example `bun add --exact nitro-ui-core@0.6.1 nitro-ui-renderer@0.6.1 nitro-ui-navigation@0.6.1 nitro-ui-cli@0.6.1` (and `nitro-ui-glass@0.6.1` if you use it). A surface that calls `Linking` also needs `nitro-links@0.6.1`: in Nitro UI 0.6.1 `Linking` lives in that package. A package left at an older version keeps an older copy of the five patched packages in `node_modules`, and the patch step refuses the project again.

## 2. Add the two packages from the npm registry

```sh
bun add --exact nitro-ui-brownfield@0.2.0
bun add --exact --dev nitro-ui-brownfield-cli@0.2.0
```

This installs the project's dependencies for the first time, so the starter's `postinstall` runs `nitro-ui prepare` once.

To install from a local registry instead (how the pre-release test runs), do [Appendix A](#appendix-a-install-from-a-local-registry) first and then come back to step 3.

**You should see** `nitro-ui-brownfield` in `dependencies` and `nitro-ui-brownfield-cli` in `devDependencies`, both at the version you added, and the file `node_modules/.bin/nuib`. This prints a version:

```sh
bunx --bun nuib --version      # 0.2.0
```

## 3. Apply the Nitro UI patches

```sh
bunx --bun nuib patches install
bunx nitro-ui prepare --clean
```

`nitro-ui prepare --clean` may end with "Native project changes are pending. Run nitro-ui upgrade to read the migration guides." That message is Nitro UI's own and is about the starter's native projects; it does not concern the patches, and you can go on.

`install` checks that the five patched packages (`nitro-ui-bundler`, `nitro-ui-dev`, `nitro-ui-navigation`, `nitro-ui-renderer`, `nitro-ui-runtime`) are installed at exactly 0.6.1 and writes nothing otherwise. Then it copies the patch files into `patches/nuib/`, adds one `patchedDependencies` entry per package to `package.json`, runs `bun install` and verifies the patched files. `nitro-ui prepare --clean` refreshes the native files the Nitro UI CLI copies.

`nuib patches install --dry-run` prints what would change and changes nothing.

**You should see**, at the end of `install`:

```
  nitro-ui-bundler@0.6.1: patched (6 files)
  nitro-ui-dev@0.6.1: patched (7 files)
  nitro-ui-navigation@0.6.1: patched (5 files)
  nitro-ui-renderer@0.6.1: patched (24 files)
  nitro-ui-runtime@0.6.1: patched (7 files)
nuib patches: Nitro UI 0.6.1 patches installed and verified.
Next: run nitro-ui prepare --clean (the Nitro UI CLI copies Package.swift and keeps native build caches). Commit package.json, bun.lock and patches/nuib/.
```

Check it again at any time, read only:

```sh
bunx --bun nuib patches verify     # exit 0 and "the Nitro UI 0.6.1 patches are installed and verified."
```

Commit `package.json`, `bun.lock` and `patches/nuib/`. A teammate's plain `bun install` then applies the same patches.

## 4. Declare a surface

Add the `brownfield` key to `package.json`, next to the dependencies:

```json
"brownfield": {
  "name": "HostUI",
  "version": "0.1.0",
  "ios": { "minimum": "16.0" },
  "android": { "minSdk": 26, "group": "com.example", "artifact": "host-ui" }
}
```

`name` is what the native app imports (iOS module, Kotlin facade `HostUI`); the Kotlin package is `<group>.<name in lower case>`, here `com.example.hostui`. Add a platform section only for a platform you package.

Replace `src/index.tsx` with:

```tsx
import { registerSurface } from 'nitro-ui-brownfield'
import { Profile, type ProfileProps } from './Profile'

registerSurface<ProfileProps>('Profile', Profile)
```

Create `src/Profile.tsx`:

```tsx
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

The props type is the contract: `nuib package` reads it and generates `Profile.viewController(userName:)` for Swift and `Profile.fragment(userName)` for Kotlin. Props must be JSON: strings, numbers, booleans, unions of string literals, objects and arrays of those.

**You should see** `bun run typecheck` finish with no errors.

## 5. Package, then consume: iOS

```sh
bunx --bun nuib package --platform ios
```

The first run takes several minutes, because it compiles the native engine. The last step scans the binaries for build-machine paths.

**You should see** the command end without an error. Its last line is the check of the produced files, `ios: leak check: no build-machine path in N files and 0 archive entries` (an XCFramework is a directory, so there are no archive entries to open; on Android the AAR and its jars are archives, so that number is large). Then these paths:

```sh
ls .nuib/out/manifest.json .nuib/out/ios/HostUI/Package.swift
ls -d .nuib/out/ios/HostUI/HostUI.xcframework
```

In your native iOS app, in Xcode: File, Add Package Dependencies, Add Local, choose `Surfaces/.nuib/out/ios/HostUI`, and link the product `HostUI` to your app target. The framework is dynamic, and Xcode embeds it. Your app needs no C++ setting, search path or script phase. The binary has arm64 slices only, so build for an arm64 simulator or a device.

Start the runtime once, at launch, and push the surface:

```swift
// AppDelegate.swift
import HostUI
import UIKit

func application(_ application: UIApplication,
                 didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
  HostUI.start(policy: .lazy)   // .lazy boots Nitro UI when the first surface opens
  return true
}

// in any view controller
navigationController?.pushViewController(Profile.viewController(userName: "Ada"), animated: true)
```

The module you import is the artifact name, `HostUI`. It holds the base API (for example `BrownfieldRuntime` and `SurfaceHostView`) and the generated functions. `NitroBrownfield` is the base module's name only when an app builds the library from source.

Build and run on an arm64 simulator. After you repackage, build with a fresh derived data path so Xcode does not keep the old framework.

**You should see** your app run, and the screen you push show "Profile of Ada".

## 6. Package, then consume: Android

```sh
bunx --bun nuib package --platform android
```

**You should see** the command end without an error, with a last line `android: leak check: no build-machine path in N files and M archive entries`, and the Maven repository:

```sh
ls .nuib/out/manifest.json
find .nuib/out/android/maven -name '*.aar'
```

In your native Android app, add the local Maven repository to the repositories of `settings.gradle.kts` (the path is where you created the project):

```kotlin
dependencyResolutionManagement {
  repositories {
    google()
    mavenCentral()
    maven { url = uri("<path to Surfaces>/.nuib/out/android/maven") }
  }
}
```

In `app/build.gradle.kts`, add the dependency and restrict the ABI. The AAR's own native libraries are `arm64-v8a` only, and without the filter a device whose primary ABI is another one crashes at the first start:

```kotlin
android {
  defaultConfig {
    ndk { abiFilters += "arm64-v8a" }
  }
}
dependencies {
  implementation("com.example:host-ui:0.1.0")
}
```

Start the runtime once in your `Application` class and push the surface on your own Fragment back stack:

```kotlin
// Application.onCreate()
import com.example.hostui.HostUI
import nitroui.brownfield.BootPolicy

HostUI.start(this, BootPolicy.LAZY)

// in an Activity
supportFragmentManager.beginTransaction()
  .replace(R.id.content, Profile.fragment(userName = "Ada"))   // import com.example.hostui.Profile
  .addToBackStack(null)
  .commit()
```

Build and run on the `arm64-v8a` emulator or device.

**You should see** your app run, and the screen you push show "Profile of Ada".

## 7. Develop the React side live

Point the key at your native projects (paths are relative to the React project):

```json
"hosts": { "ios": "../ios-app", "android": "../android-app" }
```

Put that inside the `brownfield` object, then:

```sh
bunx --bun nuib dev              # the dev server only
bunx --bun nuib dev ios          # packages the dev variant, builds and opens the host app on the booted simulator
bunx --bun nuib dev android      # the same on the running emulator
```

With more than one simulator or emulator running, add `--device <udid or name>` (Android: the serial). Save a file and the change appears. `q` or Ctrl-C ends it and points the host back at its normal dependency. The release artifact never contacts a server.

## 8. Undo everything

To remove the patches (this is the whole undo of the patch step):

```sh
bunx --bun nuib patches undo
bunx nitro-ui prepare --clean
```

`undo` removes only the entries and files that `install` added, runs `bun install` and checks that the five packages are back to their original files. **You should see** `nuib patches: the Nitro UI 0.6.1 patches are removed and the packages verified as original.` Your own `patchedDependencies` entries and patch files stay, and so does any change you made to `package.json` after `install`. A second `undo` does nothing and exits 0. `nuib patches undo --dry-run` shows what it would do.

If you changed `package.json` yourself after installing the patches (added a dependency, for example), `undo` keeps your changes and says so instead: `nuib patches: package.json differs from before nuib patches install only by changes made after it; the nuib entries were removed.` A second `undo` prints that there is nothing to undo and exits 0; `nuib patches verify` then exits 3, "not installed".

To remove the library from the React project: `bun remove nitro-ui-brownfield nitro-ui-brownfield-cli`, delete the `brownfield` key and `.nuib/`. To remove it from the native apps: delete the local package (iOS) or the repository line and the dependency (Android).

## When a step fails

The patch step prints one message that says what to do, with no stack trace, and exits with a code. Words in angle brackets stand for text that depends on your project.

| Exit code of `nuib patches verify` | Meaning |
| --- | --- |
| 0 | Installed, and every patched file matches |
| 1 | Error: no or damaged patch set, unreadable `package.json`, missing `node_modules`, another package manager, a workspace member, or a failed `bun install` |
| 2 | Usage error |
| 3 | Not installed |
| 4 | Partially applied, or the entries are in `package.json` but not applied |
| 5 | Wrong Nitro UI version |
| 6 | `package.json`, `patches/nuib/` and the state file disagree |
| 7 | A copy in `.nitro/native/` is older than the patches |

`install` uses 5 for a wrong version, 8 for a conflict with a patch of yours, and 6 for a state left by another version of the CLI or by an unfinished undo.

### Step 3: a Nitro UI package is not at 0.6.1 (exit 5)

```
nuib patches: this release of nuib supports Nitro UI 0.6.1 only. These packages are not at the supported version:
  nitro-ui-bundler: installed 0.3.0, supported 0.6.1
  nitro-ui-dev: installed 0.3.0, supported 0.6.1
  nitro-ui-navigation: installed 0.3.0, supported 0.6.1
  nitro-ui-renderer: installed 0.3.0, supported 0.6.1
  nitro-ui-runtime: installed 0.3.0, supported 0.6.1
Nothing was changed. Install the supported versions with this one command (a dev dependency stays a dev dependency):
  bun add --exact nitro-ui-bundler@0.6.1 nitro-ui-dev@0.6.1 nitro-ui-navigation@0.6.1 nitro-ui-renderer@0.6.1 nitro-ui-runtime@0.6.1 nitro-ui-cli@0.6.1 nitro-ui-core@0.6.1 nitro-ui-glass@0.6.1
It also moves nitro-ui-cli, nitro-ui-core and nitro-ui-glass: your app lists them at 0.3.0 and they are published from the same repository, so moving only the packages above can leave 0.3.0 copies of them installed.
then run: nuib patches install
```

Run the `bun add --exact` line it prints, then the command it names. A package that is missing reads `<name>: not installed, supported 0.6.1`. Bun does not refuse a version mismatch on its own: it leaves the package unpatched and exits 0, which is why the patch step checks first.

If you still get the message after that, another `nitro-ui-*` package of your project (`nitro-ui-core`, `nitro-ui-glass`, `nitro-ui-cli`) is at an older version and pulls in its own older copy of a patched package: the message then reads `installed 0.6.1 and 0.3.0`. Move every `nitro-ui-*` package to 0.6.1. The printed command was run for real only for a package you depend on directly.

If `node_modules` does not exist the message is `nuib patches: node_modules is missing in <app>. Run bun install first, then nuib patches install.` and the exit code is 1.

### Step 3: a patch of your own for the same package (exit 8)

```
nuib patches: package.json already patches <name>@0.6.1 with <path>. Bun allows one patch per package version, so the Nitro UI 0.6.1 patch cannot be added next to yours. Nothing was changed. Remove that entry from patchedDependencies (your patch file can stay), then run nuib patches install again.
```

Remove your entry for that package from `patchedDependencies`; your patch file can stay on disk. Only one patch can apply to a package version. The same exit code appears when a file is already where a patch file goes: `nuib patches: patches/nuib/<file> already exists and is not the file nuib installs (its content differs and patches/nuib/state.json does not record it). Nothing was changed. Move that file elsewhere, then run nuib patches install again.`

### Partially patched packages (exit 4)

```
  nitro-ui-dev@0.6.1: PARTIAL, 1 of 7 files differ from the patched content: <file>
nuib patches: the Nitro UI 0.6.1 patches are partially applied. Reinstall the packages with: rm -rf node_modules && bun install
```

Related messages with the same exit code are `nuib patches: the patch entries are in package.json but not applied to node_modules. Run: bun install` and `nuib patches: the Nitro UI 0.6.1 patches are not installed, but node_modules has patched files. Reinstall the packages with: rm -rf node_modules && bun install`. After `install`, `nuib patches: bun install ran, but the packages are not patched as expected. Reinstall them with: rm -rf node_modules && bun install, then run nuib patches verify.` means the same. A hand edit inside a patched package, an install that stopped halfway, or a `node_modules` from before the entries were added cause it. Delete `node_modules`, run `bun install`, then `bunx --bun nuib patches verify`.

### An install or an undo that did not finish (exit 6, or 1)

`verify` lists `an nuib patches install did not finish` or `an nuib patches undo did not finish`. `install` refuses to run after an unfinished undo: `nuib patches: an nuib patches undo did not finish. Run nuib patches undo first. Nothing was changed.` If `bun install` failed during either command, it exits 1, prints `bun install failed (exit N):` and the last 25 lines of Bun's output, then says to fix the problem and run `bun install` then `nuib patches verify`, or to run `nuib patches undo` again. Run the same command again: it resumes from the state file. To go back to the original packages, run `undo`.

### The state file, `package.json` and the patch files disagree (exit 6)

```
nuib patches: package.json, patches/nuib/ and patches/nuib/state.json disagree. Restore them with nuib patches install, or remove them with nuib patches undo.
```

Above that line `verify` lists what differs (a missing entry, a missing or changed patch file, a missing or foreign state file). A merge that dropped an entry, a deleted patch file, or a state file from another version of the CLI cause it. Run `nuib patches install` to restore the current patch set, or `nuib patches undo` to remove it; for a state file from another CLI version, run `undo` and then `install`. If `state.json` cannot be read: `nuib patches: patches/nuib/state.json is not a state file this nuib can read. Restore it from version control, or delete it and run nuib patches undo.`

### `nitro-ui prepare --clean` is needed (exit 7)

```
nuib patches: .nitro/native/<package>/<file> is older than the installed patches. Run: nitro-ui prepare --clean
```

The Nitro UI CLI copies `Package.swift` instead of linking it and keeps native build caches, so after a patch is applied or removed those copies are stale. Run `bunx nitro-ui prepare --clean`. Whether SwiftPM, Gradle and CMake rebuild correctly after a patch change without `--clean` was not verified.

### Other patch messages

| You see | Cause and fix |
| --- | --- |
| `nuib patches: this app has package-lock.json and no bun.lock. The Nitro UI patches are applied by Bun only (the Nitro UI CLI requires Bun). Nothing was changed.` (exit 1; the file can also be `npm-shrinkwrap.json`, `yarn.lock` or `pnpm-lock.yaml`) | Use Bun for this project. |
| `nuib patches: <app> has no bun.lock but <dir> has: Bun reads patchedDependencies only from the root package.json. Run nuib patches with --app <dir>. Nothing was changed.` (exit 1) | You ran it in a workspace member. Run it from the workspace root, or pass `--app <root>`. |
| `nuib patches: no package.json in <app>. Run it from the app root (or pass --app <dir>).` (exit 1) | Run it where `package.json` and `bun.lock` are, or pass `--app <dir>`. |
| `nuib patches: cannot read package.json: <reason> at line <n>. Nothing was changed.` (exit 1) | Fix the syntax error at that line. |
| `nuib patches: this nuib build ships no Nitro UI patch set (<path> is missing).` or `nuib patches: the patch set is damaged: <what>. Reinstall nuib.` (exit 1) | The installed CLI is incomplete. Reinstall `nitro-ui-brownfield-cli`. |
| `nuib patches: Bun is required (https://bun.sh): install runs bun install so the Nitro UI packages are reinstalled with the patch set, and bun is not on PATH. Nothing was changed.` (exit 1) | Install Bun and put it on `PATH`. |
| `nuib patches: unknown subcommand "<x>". Use install, verify, undo or status (nuib patches --help).` (exit 2) | Use one of `install`, `verify`, `undo`, `status`. |
| `nuib patches: --dry-run applies to install and undo only` (exit 2; the same for `--no-install`) | Remove the option from `verify` or `status`. |
| `nuib patches: <sub> failed: <message>` (exit 1) | An error the patch step does not expect. Run it again and report the message if it repeats. |

### Undo messages

- Nothing installed, exit 0: `nuib patches: nothing to undo: no Nitro UI 0.6.1 patches from nuib are installed.`
- Packages still differ after the reinstall, exit 4, state file kept: `nuib patches: bun install ran, but these packages still differ from the original. Reinstall them with: rm -rf node_modules && bun install, then run nuib patches undo again.`
- With `--no-install`: `nuib patches: bun install was not run (--no-install). Run bun install, then nuib patches undo again to verify and remove patches/nuib/state.json.`

### Step 4 to 6: packaging and Bun

- `nuib package: Bun is required (https://bun.sh): it runs the Nitro UI CLI and bundler, which run only on Bun. Run it as: bunx --bun nuib package` (exit 1). `nuib dev`, `package`, `link` and `unlink` need Bun as the runtime; that is why this guide writes `bunx --bun nuib`. `--version`, `--help`, `check` and `patches` also run on Node 24 or newer.
- `No "brownfield" key in <file>. Add one, for example: ...`: add the key from step 4 to the `package.json` of the React project, and run the command from that directory (or pass `--project <dir>`).
- `The project has N image asset(s) (...). They cannot go into the XCFramework yet: ...`: iOS packaging does not support bundled images, because the renderer loads them from the app's main bundle only. Package Android only, or ship the images inside the native apps and load them by name with `new ImageLoader(async () => ({ resourceName: '<name>' }))` from `nitro-ui-renderer/hybrids`: an image of the app's main bundle on iOS, a drawable resource on Android. Android packages bundled images.
- `<platform>: the packaged artifacts carry build-machine paths; nothing was published to <out>.`: the release variant refuses an artifact that holds the path of your home directory, a temporary directory or your project. The report below the line names the file and the text. Nothing is promoted and no manifest is written.
- A crash at the first start on Android with `UnsatisfiedLinkError`: the `ndk { abiFilters += "arm64-v8a" }` line is missing, or the device is not `arm64-v8a`.

## Known limits

These are known and left as they are in this preview. Found by reading means nobody reproduced it on a device.

**Android, several Activities.** The deprecated `AndroidHost.context`, which the patch set keeps so that packages built against stock Nitro UI still compile, returns the context of the host attached last. With several Activities showing React at once, a `nitro-ui-glass` view created through it starts on that host's Activity even when another shows it. No workaround in this preview.

**Android, a tab bar shown in another Activity.** A tab bar created while one host is current and shown later under a second host in another Activity keeps the first host's theme, because every host counts its attachments from 1 and the view cannot tell the two hosts apart. The surfaces this library mounts do not reach this case: it mounts one host per navigation tree. Use one host per navigation tree. Found by reading.

**Android, a screen shown only in a modal sheet.** A screen presented directly as a sheet has no host, so it gets no Activity notifications: after a dark-mode switch it keeps its old background colour until the sheet is closed and reopened. Found by reading.

**Android, predictive back.** The system shows the preview of the back gesture only in an app that opts in. If you want it on the screens that hold a surface, set `android:enableOnBackInvokedCallback="true"` on the `<application>` element (or on the Activity) of your app's manifest. Without it, back still works, without the preview.

**Android, `Keyboard.dismiss()` while the keyboard is closing.** The dismissal object is created only while a dismissal is in flight, so that nothing stays in your app's content view. A call that arrives while the keyboard is already animating closed resolves at once, where stock Nitro UI waited for the animation to end. Inferred from the code, not observed on a device.

**What the patch step does and does not check.** `nuib patches verify` hashes the files the patches touch, not the rest of a package. It does not build native code. Run `nitro-ui prepare --clean` after `install` and `undo`. Two `nuib patches` commands at the same time on the same app are not guarded. The stale-copy check sees only the files `nitro-ui prepare` copied.

**Platforms.** Bun is the only supported package manager. In a workspace, run the patch step from the root. The patch step was exercised with Bun 1.4.5 on macOS arm64. The JavaScript test suites also run on Linux in CI. Not covered: other Bun versions, Windows, packaging a project on Linux, npm, pnpm, Yarn, and physical devices.

**Artifacts.** Android artifacts carry `arm64-v8a` libraries only, iOS artifacts arm64 slices only, and iOS packaging needs an Apple silicon Mac. Android packaging on Linux was not verified. iOS packaging stops when the project has bundled images.

**Fixed upstream, carried here.** A crash fix upstream ([margelo/nitro-ui#886](https://github.com/margelo/nitro-ui/pull/886), merged) is in Nitro UI since 0.3.0 for Nitro UI's own files. The patch set carries the same fix for `NitroHost.kt`, a file that exists only in the patch. The patch set also carries the change of [margelo/nitro-ui#948](https://github.com/margelo/nitro-ui/pull/948), which opens the Android development menu in apps with an AppCompat theme; it is open upstream and stays in the patch set until a Nitro UI release includes it.

## Appendix A: install from a local registry

This is how the pre-release test installs, and how you can try a build of the packages that is not on the npm registry. It needs a checkout of the public repository, Node 24 or newer (the registry rig runs Verdaccio on Node), and Bun. Nothing here publishes to the public registry: the registry binds `127.0.0.1` only and keeps our package names local.

```sh
# In the checkout of the public repository: install, and build both packages (publishing packs them without running scripts)
bun install
bun run --cwd packages/nitro-ui-brownfield build
bun run --cwd packages/nitro-ui-brownfield-cli build

# Start the registry. Our two names are declared local, so they are never asked of the public registry.
cd scripts/registry
bun install
bun src/cli.ts start --port 4873 --local nitro-ui-brownfield --local nitro-ui-brownfield-cli

# Publish both packages to it
bun src/cli.ts publish-local --registry http://127.0.0.1:4873/ ../../packages/nitro-ui-brownfield ../../packages/nitro-ui-brownfield-cli
```

The repository holds a third package, the contract library `nitro-ui-brownfield-contract`. This guide does not install it; [Contracts: overview](https://nuib.gamitolab.com/communication/overview/) says what it does and how the binary `nuib package` builds carries it.

**You should see** `start` report the registry on port 4873, and `publish-local` report each package as published (or `unchanged` when the same tarball is already there). `bun src/cli.ts status --port 4873` confirms it runs.

Then, in the React project you created in step 1, point Bun at the registry. Create `bunfig.toml` in the project directory:

```toml
[install]
registry = "http://127.0.0.1:4873/"
```

The registry proxies every other package (Nitro UI's, React) to the public registry, read only. Now do step 2 (`bun add --exact ...`) and continue with step 3. An `.npmrc` with `registry=http://127.0.0.1:4873/` does the same for npm.

When you are done:

```sh
cd scripts/registry
bun src/cli.ts stop --port 4873
```

Storage is kept in the registry's home directory (by default under `$TMPDIR`, as `local-registry-4873`); delete it yourself. If your machine sets a minimum release age for npm or Bun, exempt the local registry, or a version published a minute ago is not installed.
