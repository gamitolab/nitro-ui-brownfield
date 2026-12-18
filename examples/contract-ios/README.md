# contract-ios and contract-android

The example apps of `nitro-ui-brownfield-contract`: a UIKit app (this folder) and an Android app with Fragments and
Views ([`../contract-android`](../contract-android)) that host React screens rendered by Nitro UI Brownfield and talk
to them through typed contracts, in both directions. Each app has one button per scenario and a log of results, and
runs any scenario from the command line without touching the screen.

Both apps build the base (`nitro-ui-brownfield`), the contract library and Nitro UI from source, one of the two ways
the library's README describes; the other is the binary `nuib package` builds, which carries the library and the
generated code for a project with contracts. They share one React project: `../contract-android/src` is a copy of `src`, so
each app is a complete Nitro UI project of its own, and `bun run check:same` fails when the copies differ.

The library binds itself to the base: in JavaScript when the package is imported, on iOS at the first call into the
library, on Android at the first entry into the library, on the main thread (there is no manifest provider). So the
apps register their host providers at launch, before they configure the runtime.

## Layout

| Path | What |
| --- | --- |
| `src/contracts/*.contract.ts` | the contract set, written as a user would |
| `src/contracts-variant/` | a changed copy of one contract, only for the contract-mismatch case |
| `src/module-providers.ts` | what React provides outside any screen (`provide`, `providedValue`) |
| `src/screens/` | the React screens the host opens: `OrdersScreen`, `ShopScreen`, `EditorScreen`, `PlainScreen` |
| `src/journal.ts` | sends React's result lines to the host's log through the `Journal` contract |
| `scripts/contracts.ts` | runs the generator and stages the library with this app's contracts (both apps use it) |
| `scripts/check-words.ts` | the word check (both apps; see "Checks") |
| `scripts/check-same.ts` | checks that both apps have the same `src` |
| `ios/ContractIOS/` | the UIKit host: providers, scenarios, screens, home screen |
| `ios/ContractIOSTests/` | unit tests hosted by the app: the base's screen activity across modal presentations |
| `ios/ContractIOSUITests/` | the UI test that delivers the real tap the scenario `restart-on-tap` waits for |
| `../contract-android/android/app/src/main/java/…/` | the Android host, the same pieces in Kotlin |

## The contract set

| Contract | Provided by | Members | What it exercises |
| --- | --- | --- | --- |
| `Shop` | host | `translate` (sync), `quote` (sync, struct in and out), `getAccessToken` (Promise), `checkout` (Promise, struct in and out), `trackEvent` (void), `session` (value), `failNow`, `failLater` | every member kind from React to the host; a host provider that throws or rejects |
| `Journal` | host | `write` (void) | React's results reach the host's log |
| `Ticker` | host | `count` (value) | a value the host changes while a screen is covered |
| `Versioned` | host | `ping` (sync) | the hash mismatch, with `src/contracts-variant/versioned.contract.ts` |
| `Coupons` | nobody | `apply` (sync), `applyLater` (Promise) | nobody provides, on both sides |
| `Orders` | a screen (`useProvide`) and the module (`provide`) | `whoAnswers`, `showOrder` (sync), `summarize` (Promise, struct in and out), `note` (void), `cartCount` (value), `failNow`, `failLater` | every member kind from the host to React; which provider answers; provider change |
| `BackHandler` | the editor screen, enabled while there is a draft | `handleBack` (sync), `unsaved` (value) | the back button answered by React in the same call |
| `Gauge` | every orders screen | `mark` (void), `report` (sync, struct out) | the render counter behind the covered-screen check |
| `Loyalty` | the module, with `providedValue` | `points` (value), `redeem` (Promise) | a module-level value React owns |

`whoAnswers()` returns `screen:<label>` from a screen and `module` from the module-level provider, so every routing
scenario can see which provider answered: the screen the host names in the explicit form, otherwise the latest active
screen that provides the contract, otherwise the module-level provider, otherwise nobody.

## Setup

From the repository root, once:

```sh
bun install
bun run build                       # builds the packages, including the base and the contract library
cd examples/contract-ios
bun run setup                       # generate the contracts, stage the library, then nitro-ui prepare
```

`bun run setup` is explicit on purpose: a `bun install` at the repository root does not run it. Run it again after
changing a contract, after changing either library, and after every `bun install` at the root, which links
`node_modules/nitro-ui-brownfield-contract` back to the workspace package. `bun run contracts:check` exits 1 when the
generated code is missing or stale, or when that link does not point to the staged copy.

## Where generated code lives

1. Contracts live in `src/contracts/*.contract.ts`. The TypeScript half goes next to them, in `src/contracts/generated/`.
2. The native half (Nitro specs, Swift, Kotlin) must sit inside the library's own directory, in `generated/`, with
   nitrogen's output in `nitrogen/generated/`. The library's `Package.swift` and `android/library/build.gradle.kts`
   compile only those folders. They must, because the generated adapters use the library's package-internal Swift and
   internal Kotlin symbols.
3. In this repository the library is a workspace source package, so writing there would change the library for
   everyone. `scripts/contracts.ts` therefore copies the library, without its `generated/` placeholder, to
   `.contract-module/`, writes the app's native half into the copy, runs nitrogen there, and links
   `node_modules/nitro-ui-brownfield-contract` to the copy. `nitro-ui prepare`, Xcode, Gradle and the bundler all
   resolve the library through `node_modules`, so they all use the copy. An app that installs the library from a
   registry writes the same outputs straight into `node_modules/nitro-ui-brownfield-contract`.
4. The staged `generated/` folder keeps the generator's manifest between runs, so a second run writes nothing, and a
   generated file edited by hand stops the run with a message that names it instead of being overwritten.
5. Nothing generated is committed: `.contract-module/`, `src/contracts/generated/` and `node_modules/` are ignored.

## Building

```sh
cd examples/contract-ios
xcodebuild -project ios/ContractIOS.xcodeproj -scheme ContractIOS -configuration Debug \
  -destination 'generic/platform=iOS Simulator' ARCHS=arm64 -derivedDataPath build/dd \
  CODE_SIGNING_ALLOWED=NO build-for-testing
# app: build/dd/Build/Products/Debug-iphonesimulator/ContractIOS.app
```

`build-for-testing` builds the app and its test target. The tests need a simulator:

```sh
xcodebuild test -project ios/ContractIOS.xcodeproj -scheme ContractIOS \
  -destination 'platform=iOS Simulator,name=iPhone 17' -derivedDataPath build/dd
```

`SurfaceActivityPresentationTests` checks the base's screen activity (`BrownfieldRuntime.activity(ofSurface:)`) across
modal presentations, which only reach a window inside an app: a card over full screen leaves the screen below active
and is the latest one, a page sheet leaves it active, a full-screen cover makes it inactive, and a second host of the
same descriptor fails as a duplicate without speaking for it.

## Running the scenarios

Each scenario runs from a launch argument about 2 s after launch; `all` runs every scenario in order. Relaunch the
app between single scenarios, so each starts from the home screen.

```sh
xcrun simctl install <device> build/dd/Build/Products/Debug-iphonesimulator/ContractIOS.app
xcrun simctl launch <device> dev.nitroui.brownfield.example.contract.ios -ContractScenario all
xcrun simctl spawn <device> log stream --style compact --predicate 'eventMessage CONTAINS "[contract-demo]"'
```

Every line starts with `[contract-demo] `. A scenario writes `<id> STEP start`, possibly more `STEP` lines, then
exactly one result line, `<id> PASS <notes>` or `<id> FAIL <notes>`; in a FAIL line each failed check is marked
`MISSED`. `all` ends with `all DONE 24 scenarios`. React's own checks write the same kind of line through `Journal`,
and the same lines appear in the home screen's log.

```text
[contract-demo] explicit-named STEP start
[contract-demo] explicit-named PASS explicit form answers screen:A; explicit form reaches the covered screen -> value:screen:A
```

| Scenario | What a PASS shows |
| --- | --- |
| `host-calls` | the host calls every member kind of a React provider; state set inside a sync call is committed when it returns |
| `host-void` | a host `void` call runs before it returns on the main thread, throws a typed failure, and runs later from a background thread |
| `react-checks` | React calls every member kind of a host provider; host failures, nobody providing, and a module-level React provider |
| `explicit-named` | the explicit form reaches the named screen, also while it is covered |
| `explicit-not-provided` | the explicit form to a screen that does not provide fails with `notProvidedHere` |
| `latest-two-active` | of two active embedded screens, the one activated later answers |
| `latest-push` | a pushed screen answers, and the one below answers again after the pop |
| `latest-tabs` | the hidden tab's screen does not answer |
| `latest-sheet` | a native sheet leaves the screen below active; a React screen in a sheet answers |
| `latest-cover` | two screens under a full-screen native cover keep their order when it is dismissed |
| `module-fallback` | with no active screen providing, the module-level provider answers |
| `nobody-provides` | nobody provides: a sync call throws and a Promise call fails with `noProvider`, and the host falls back |
| `provider-change` | one held reference and one listener follow the provider from module to screen and back |
| `host-swap` | the host replaces its provider; React's reference and value follow |
| `covered-value` | a value that changes 100 times while its screen is covered renders 0 times, then once with the last value |
| `back-sync` | React answers the back button synchronously, its state change is committed in the same call, then the host closes the screen |
| `thread-sync` | a sync call off the main thread fails with `wrongThread` and nothing crashes |
| `thread-promise` | a Promise call started off the main thread answers |
| `host-provider-failed` | a React provider that throws or rejects reaches the host as `providerFailed` |
| `restart` | a runtime restart drops the old runtime's providers; the module-level provider comes back; host providers survive |
| `restart-in-provider` | a host provider that React is calling restarts the runtime: it is replaced after the call, not under it |
| `restart-in-listener` | a listener of a React value restarts the runtime while JavaScript delivers the change: replaced after the call |
| `restart-in-frame` | a host provider called from React's `requestAnimationFrame` restarts the runtime: replaced after the call |
| `restart-on-tap` | a real tap on "Restart from a tap" runs a React press handler that calls a host provider, which restarts the runtime: replaced after the call, and the screen is live again |

`restart-on-tap` waits up to 60 s for a tap on "Restart from a tap" in the screen "Orders screen T"; without one it
fails. A person taps it, or the UI test does, which launches the app with the scenario and taps when that screen
appears:

```sh
xcodebuild test -project ios/ContractIOS.xcodeproj -scheme ContractIOS \
  -destination 'platform=iOS Simulator,name=iPhone 17' -derivedDataPath build/dd \
  -only-testing:ContractIOSUITests                        # restart-on-tap alone
TEST_RUNNER_CONTRACT_SCENARIO=all xcodebuild test …        # every scenario, the tap included
```

What the log cannot show is left to a person: the screens themselves, and a contract mismatch. A normal build has a
bundle and a binary made from the same contracts, so the `mismatch` row of `react-checks` reads SKIP and the result
line names it. To see the mismatch, the bundle must be newer than the binary: `bun run contracts:variant` rewrites the
contract set with `src/contracts-variant/versioned.contract.ts`, and a Debug build that loads that bundle from a
development server, without a native rebuild, fails `ping` with `contract-mismatch` and both hashes. `bun run
contracts` restores the normal set.

## Checks

```sh
cd examples/contract-ios
bun run typecheck            # the React code against the library's real exports and the generated half
bun run contracts:check      # the generated code is up to date and linked
bun run check:words          # the word check, both apps
bun run check:same           # both apps have the same src
bun run test                 # the word check's own tests
```

The word check holds the examples to a claim of the library: app code reaches a React screen's provider without
naming the screen machinery. It reads both apps' contract files, React code, Swift, Kotlin, Android XML and the code
blocks of their READMEs, and fails when the words "surface" or "container" (any case) appear anywhere except:

- in the explicit form `<screen>.consume(…)`;
- inside a name of the base's API that a host has to write to open a screen: `SurfaceViewController`,
  `SurfaceHostView`, `SurfaceDescriptor`, `SurfaceValue`, `SurfaceFragment`, `registerSurface`.

It skips files the user does not write (generated code, `node_modules`, `.nitro`, build folders), the scripts
themselves, the iOS test target (it tests the base's own screen API), README prose, and Xcode and Gradle project files.
