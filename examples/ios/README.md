# iOS example

An existing UIKit app with a native list. One row pushes a React surface as a full screen (`Profile`) on the app's own
navigation stack; another opens a native screen that embeds a React block (`Counter`) and changes its props from a
native stepper; the third embeds a block with a text field (`Note`), resizes it, and takes it out of the screen and
puts it back. Everything else is UIKit.

The app consumes the React project in [`../surfaces`](../surfaces) as **one binary**: the Swift package
`HostUI` that `nuib package` writes to `examples/surfaces/.nuib/out/ios/HostUI` (one `binaryTarget`,
`HostUI.xcframework`). The app imports only `HostUI`, which holds the library's API and the types generated from the
surfaces' props (`Profile.viewController(userName:)`, `Counter.view(count:)`, `HostUI.start(policy:)`). It has no
JavaScript, no `package.json`, no C++ interop setting, no search path into the repository and no script build phase.

## Prerequisites

See [the requirements page](https://nuib.gamitolab.com/start/requirements/). In short: a Mac with Apple silicon, Xcode, and Bun.
The binary has arm64 slices only (iOS simulator and device), so build for an arm64 simulator. It runs on Nitro UI 0.6.1, the version the library in this repository supports; the `nuib patches install` step below applies the library's patches to it.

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
bun run package --platform ios                         # nuib package; the first run takes several minutes
```

Then open `examples/ios/ios/HostIOSBinary.xcodeproj` in Xcode, pick the `HostIOSBinary` scheme and an iPhone
simulator, and run. Or from the command line, with the name of a simulator you have:

```sh
cd examples/ios
SIMULATOR="iPhone 17"                                  # any arm64 iOS simulator
xcodebuild -project ios/HostIOSBinary.xcodeproj -scheme HostIOSBinary \
  -destination "platform=iOS Simulator,name=$SIMULATOR" -derivedDataPath build/dd ARCHS=arm64 build
# To build without any simulator present, use -destination "generic/platform=iOS Simulator" above.
xcrun simctl boot "$SIMULATOR" 2>/dev/null || true
xcrun simctl install "$SIMULATOR" build/dd/Build/Products/Debug-iphonesimulator/HostIOSBinary.app
xcrun simctl launch "$SIMULATOR" dev.nitroui.brownfield.example.ios
```

On screen: a list titled "Native app". "Full-screen React surface" shows "Profile of Ada"; "Embedded React block"
shows a green block "Native count: 0" that follows the native stepper.

The app also uses the contracts of `examples/surfaces` (`src/app.contract.ts`), compiled into `HostUI`:
`AppContracts.swift` provides `AppServices` at launch, before `HostUI.start`, so the profile shows "Hello Ada, from the
native app" and its "Check in" button gets the app's answer. On the embedded block's screen, "Add a message" sets the
`messages` value the block shows, and "Ask the block" calls the block's `CounterReport.describe()` and shows the answer
under it.

After repackaging, build with a fresh `-derivedDataPath` so Xcode does not keep an older copy of the framework.

## Develop the React side

From `examples/surfaces`, `bun run dev ios` (`nuib dev ios`) packages the dev variant, points this app at it, builds,
installs and launches it on the booted simulator with the dev server; save a file in `examples/surfaces/src` and the
change appears. `q` ends it and points the app back at the release package. The app's source has nothing for
development: only the linked artifact changes. The manual steps (`nuib link --dev ../ios`, `nuib unlink ../ios`) are in
the CLI's `docs/advanced.md`.

To open a screen at launch without a tap, start the app with `-HostOpenScreen <row id>` (`home.fullScreen`,
`home.embedded` or `home.note`), for example
`xcrun simctl launch <device> dev.nitroui.brownfield.example.ios -HostOpenScreen home.note`.

## Tests

```sh
cd examples/ios
xcodebuild -project ios/HostIOSBinary.xcodeproj -scheme HostIOSBinary \
  -destination "platform=iOS Simulator,name=$SIMULATOR" -derivedDataPath build/dd CODE_SIGNING_ALLOWED=NO test
```

`ContractUITests` checks the contracts through the binary: React calls the app (the greeting, a sync call, and "Check
in", a Promise call), the app calls the block and shows what it renders, and a value the app sets reaches the block.
`HostIOSUITests` opens the three screens: it opens a link from a surface, shows the keyboard over the `Note` block,
resizes that block, re-attaches it, and switches the app's window between light and dark with the block open. `VariantUITests` checks that the release artifact ignores a dev server pairing;
its dev cases run against the dev variant (after `nuib link --dev ../ios`, build with
`-workspace ios/HostIOSBinary.xcodeproj/project.xcworkspace` and set `TEST_RUNNER_NUIB_VARIANT=dev`; add
`TEST_RUNNER_HOST_DEV_SERVER=<url>` for the server-up case, and `TEST_RUNNER_NUIB_RECORDED_SERVER=<host:port>` when
`dev.port` is not 8081).
