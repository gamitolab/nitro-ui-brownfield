# contract-ios and contract-android

The example apps of `nitro-ui-brownfield-contract`: a UIKit app and an Android app that host React screens rendered by Nitro UI Brownfield and talk to them through typed contracts, in both directions. Each app has one button per scenario and a log of results. `RUNSHEET.md` explains how to build, install and run them on a device.

Both apps consume the base (`nitro-ui-brownfield`) and the contract library from sources, like `apps/host-ios` and `apps/host-android`. They share one React project: `apps/contract-android/src` is a copy of `apps/contract-ios/src`, and `bun scripts/check-same.ts` fails when the copies differ.

The library binds itself to the base: in JavaScript when the package is imported, on iOS at the first call into the library, on Android at process start (a manifest provider). So the apps register their host providers at launch, before they configure the runtime, and never see a "not bound" failure.

## Layout

| Path | What |
| --- | --- |
| `src/contracts/*.contract.ts` | the contract set, written as a user would |
| `src/contracts-variant/` | a changed copy of one contract, only for the mismatch scenario |
| `src/module-providers.ts` | what React provides outside any screen (`provide`, `providedValue`) |
| `src/screens/` | the React screens the host opens: `OrdersScreen`, `ShopScreen`, `EditorScreen`, `PlainScreen` |
| `src/journal.ts` | sends React's result lines to the host's log through the `Journal` contract |
| `scripts/contracts.ts` | runs the generator and stages the library with this app's contracts (both apps use it) |
| `scripts/check-words.ts` | the S8 check (both apps) |
| `scripts/check-same.ts` | checks that both apps have the same `src` |
| `ios/ContractIOS/` | the UIKit host: providers, scenarios, screens, home screen |
| `../contract-android/android/app/src/main/java/…/` | the Android host, the same pieces in Kotlin |

## The contract set

| Contract | Provided by | Members | What it exercises |
| --- | --- | --- | --- |
| `Shop` | host | `translate` (sync), `quote` (sync, struct in and out), `getAccessToken` (Promise), `checkout` (Promise, struct in and out), `trackEvent` (void), `session` (value), `failNow`, `failLater` | every member kind from React to the host; a host provider that throws or rejects |
| `Journal` | host | `write` (void) | React's results reach the host's log |
| `Ticker` | host | `count` (value) | a value the host changes while a screen is covered |
| `Versioned` | host | `ping` (sync) | the hash mismatch, with `src/contracts-variant/versioned.contract.ts` |
| `Coupons` | nobody | `apply` (sync), `applyLater` (Promise) | rule 4, on both sides |
| `Orders` | a screen (`useProvide`) and the module (`provide`) | `whoAnswers`, `showOrder` (sync), `summarize` (Promise, struct in and out), `note` (void), `cartCount` (value), `failNow`, `failLater` | every member kind from the host to React; rules 1, 2 and 3; provider change |
| `BackHandler` | the editor screen, enabled while there is a draft | `handleBack` (sync), `unsaved` (value) | the back button answered by React in the same call |
| `Gauge` | every orders screen | `mark` (void), `report` (sync, struct out) | the render counter behind the gate check |
| `Loyalty` | the module, with `providedValue` | `points` (value), `redeem` (Promise) | a module-level value React owns |

`whoAnswers()` returns `screen:<label>` from a screen and `module` from the module-level provider, so every routing scenario can see which line answered.

## Where generated code lives

```sh
bun run contracts            # generate, stage the library, run nitrogen
bun run contracts:check      # exit 1 when the generated code is missing or stale
```

The rule this app follows:

1. Contracts live in `src/contracts/*.contract.ts`. The TypeScript half goes next to them, in `src/contracts/generated/`.
2. The native half (Nitro specs, Swift, Kotlin) must sit inside the library's own directory, in `generated/`, with nitrogen's output in `nitrogen/generated/`. The library's `Package.swift` and `android/library/build.gradle.kts` compile only those folders. They must, because the generated adapters use the library's package-internal Swift and internal Kotlin symbols.
3. In this repository the library is a workspace source package, so writing there would change the library for everyone. `scripts/contracts.ts` therefore copies the library, without its `generated/` placeholder (the library ships no contract code), to `.contract-module/`, writes the app's native half into the copy, runs nitrogen there, and links `node_modules/nitro-ui-brownfield-contract` to the copy. `nitro-ui prepare`, Xcode, Gradle and the bundler all resolve the library through `node_modules`, so they all use the copy. An app that installs the library from a registry would write the same outputs straight into `node_modules/nitro-ui-brownfield-contract`.
4. Nothing generated is committed: `.contract-module/`, `src/contracts/generated/` and `node_modules/` are ignored. `postinstall` runs `bun run contracts` before `nitro-ui prepare`. After changing a contract or the library, run `bun run contracts` again.

## Building

```sh
bun install                         # at the repository root
cd apps/contract-ios
bun run contracts && bun run prepare:native
xcodebuild -project ios/ContractIOS.xcodeproj -scheme ContractIOS -configuration Debug \
  -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

```sh
cd apps/contract-android
bun run contracts && bun run prepare:native
android/gradlew -p android :app:assembleDebug
```

## Checks

```sh
cd apps/contract-ios
bun run typecheck            # the React code against the library's real exports and the generated half
bun scripts/check-words.ts   # S8, both apps
bun scripts/check-same.ts    # both apps have the same src
bun test scripts             # the S8 check's own tests
```

`check-words.ts` (spec S8) reads both apps' contract files, React code, Swift, Kotlin, Android XML and the code blocks of their READMEs. The words "surface" and "container", in any case, may appear only:

- in the explicit form `<receiver>.consume(…)`;
- inside a name of the base's API that a host has to write to open a screen: `SurfaceViewController`, `SurfaceHostView`, `SurfaceDescriptor`, `SurfaceValue`, `SurfaceFragment`, `registerSurface`.

It skips files the user does not write (generated code, `node_modules`, `.nitro`, build folders), the scripts themselves (they must name the words), `RUNSHEET.md`, README prose, and Xcode and Gradle project files.
