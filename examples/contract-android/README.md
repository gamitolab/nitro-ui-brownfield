# contract-android

The Android example app of `nitro-ui-brownfield-contract`. It is the twin of `apps/contract-ios`. Read `../contract-ios/README.md` for the contract set, where generated code lives and the checks. Read `../contract-ios/RUNSHEET.md` to run it on an emulator.

`src/` is a copy of `../contract-ios/src`; `bun run check:same` fails when they differ. The host app is in `android/app/src/main/java/dev/nitroui/brownfield/contract/android/`:

| File | What |
| --- | --- |
| `DemoApplication.kt` | registers the host's providers, then configures the runtime with an eager boot |
| `HostProviders.kt` | the host's `Shop`, `Journal`, `Ticker` and `Versioned` providers, in plain Kotlin |
| `MainActivity.kt` | the native back stack, the back button (`BackHandler`) and the home screen |
| `Screens.kt` | the React screens, opened through the base's API, and the native screens around them |
| `Scenarios.kt` | one suspend function per scenario; `restart-in-provider` and `restart-in-listener` exist only here: they restart the runtime from inside a JavaScript call, which the base runs on the next main-looper turn |
| `Coroutines.kt`, `DemoLog.kt` | main-thread coroutines with the standard library alone; the log and the checks |

```sh
bun run contracts && bun run prepare:native
android/gradlew -p android :app:assembleDebug
adb shell am start -n dev.nitroui.brownfield.contract.android/.MainActivity --es scenario all
adb logcat -s ContractDemo
```
