# contract-android

The Android example app of `nitro-ui-brownfield-contract`, the twin of [`../contract-ios`](../contract-ios). Read
[`../contract-ios/README.md`](../contract-ios/README.md) for the contract set, where generated code lives, the
scenario list and the checks.

`src/` is a copy of `../contract-ios/src`; `bun run check:same` fails when they differ. The host app is in
`android/app/src/main/java/dev/nitroui/brownfield/example/contract/android/`:

| File | What |
| --- | --- |
| `DemoApplication.kt` | registers the host's providers, then configures the runtime with an eager boot |
| `HostProviders.kt` | the host's `Shop`, `Journal`, `Ticker` and `Versioned` providers, in plain Kotlin |
| `MainActivity.kt` | the native back stack, the back button (`BackHandler`) and the home screen |
| `Screens.kt` | the React screens, opened through the base's API, and the native screens around them |
| `Scenarios.kt` | one suspend function per scenario |
| `Coroutines.kt`, `DemoLog.kt` | main-thread coroutines with the standard library alone; the log and the checks |

## Setup and build

After the repository setup in [`../contract-ios/README.md`](../contract-ios/README.md) (`bun install` and `bun run
build` at the root):

```sh
cd examples/contract-android
bun run setup                       # generate the contracts, stage the library, then nitro-ui prepare
android/gradlew -p android :app:assembleDebug
# apk: android/app/build/outputs/apk/debug/app-debug.apk
```

The Android SDK with platform 36 and NDK 29.0.14206865 are needed: the build compiles Nitro UI and both libraries
from source. Debug builds use the Android SDK's default debug key; no keystore is committed.

## Running the scenarios

```sh
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb logcat -c
adb shell am start -n dev.nitroui.brownfield.example.contract.android/.MainActivity --es scenario all
adb logcat -s ContractDemo
```

The result lines appear in logcat under the tag `ContractDemo`, with the same `[contract-demo] ` prefix and format as
on iOS; `all` ends with `all DONE 25 scenarios`. Use `am force-stop dev.nitroui.brownfield.example.contract.android`
between single scenarios. A struct prints in Kotlin's form (`OrderSummary(id=A-42, lines=2.0, label=A)`) and a
`void` result as `value:kotlin.Unit`.

The three `restart-in-*` scenarios restart the runtime from host code that JavaScript is running, each reaching it
through another entry into JavaScript: React's own call into a host provider (`restart-in-provider`), the host's
synchronous call whose value change reaches a native listener (`restart-in-listener`), and React's
`requestAnimationFrame` callback, run by the platform's frame callback with no host call on the stack
(`restart-in-frame`). Each PASS line lists the native frames that were on the Java stack. The base defers such a
restart to the next main-looper turn and tells "inside JavaScript" from those frames; a restart it did not defer would
destroy the runtime under the running JavaScript and end the process. So the app calls `restart()` only when the
stack reads as inside JavaScript, and otherwise writes a FAIL line instead of crashing. Each scenario then checks that
`restart()` returned before the runtime changed, that a new runtime came later, and that the screen is live again.

`restart-on-tap` does the same from a real tap: it opens "Orders screen T" and waits up to 60 s for a tap on its
"Restart from a tap" button, whose React press handler calls the host provider `Journal.write`, which restarts the
runtime. Tap it by hand, or find its bounds with `adb shell uiautomator dump` and send `adb shell input tap <x> <y>`.

Android has one scenario more than iOS, `first-entry-promise`, about the first entry into the contract library.
`DemoApplication` makes it at launch, before the host's providers and the runtime: a Promise call (`Orders.summarize`,
which the bundle provides at module level) from a background thread. The scenario passes when that call resolved with
React's answer (`label=module`).
