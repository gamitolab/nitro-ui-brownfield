# nitro-ui-brownfield-cli (`nuib`)

Build tools for Nitro UI Brownfield: a native app consumes a React project as one binary dependency per platform,
and `nuib` turns the React project into it. For day-to-day work you need one key in `package.json` and one command.

**Preview, and independent.** This is a preview release, version 0.2.0. It is an independent, third-party library built on the Nitro UI framework by Margelo. It is not made, sponsored, reviewed or endorsed by Margelo or the Nitro UI team. "Nitro UI" and "Margelo" are used only to say what this library works with.

```json
"brownfield": {
  "name": "ShopReact",
  "version": "0.1.0",
  "ios": { "minimum": "16.0" },
  "android": { "minSdk": 26, "group": "com.example", "artifact": "shop-react" },
  "dev": { "port": 8081 },
  "hosts": { "ios": "../ios-app", "android": "../android-app" }
}
```

```sh
nuib dev                 # start the dev server
nuib dev ios             # open the iOS host app on the booted simulator, with the React project live in it
nuib dev android         # the same on the running Android emulator
nuib dev ios --viewer    # open the viewer app instead of the host (also with android)
```

`nuib dev ios` packages the dev variant (cached), points the host at it, builds and installs the host, starts the dev
server and launches the app; save a file and the change appears. `q` or Ctrl-C ends it and points the host back at
its published dependency. `hosts` paths are relative to the React project; `dev.port` defaults to 8081. Details:
[`nuib dev`](#nuib-dev) and [Configuration](#configuration-the-brownfield-key).

Before the first run and in common cases ([details](#first-run-and-common-cases)):

- **Fresh checkout:** install the dependencies and boot a simulator (or start an emulator). If the host app declares
  the artifact by a local path that does not exist yet (the example hosts point at `.nuib/out`), run
  `nuib package --platform ios` once first.
- **Several simulators or emulators running:** add `--device <udid|name>` (Android: `--device <serial>`).
- **The dev variant without a server:** quit with `q`, then open the installed app from the simulator's home
  screen; it shows its embedded content and a notice naming the server it tried.
- **Timings:** the library logs `[brownfield] stage=…` lines. On iOS the artifact decides: the dev variant always
  logs, the release variant with the launch argument `-BrownfieldLogging YES`, in any host configuration. On Android
  a debuggable host logs; otherwise run `adb shell setprop log.tag.brownfield DEBUG`.

---

**Native team integrating for the first time:** start at [docs/native-integration.md](docs/native-integration.md)
(the dependency line, `<Name>.start`, opening and updating a surface, failures, process death, Debug builds,
symbolication). Other pages: [docs/check.md](docs/check.md) (what breaks an app, version proposals),
[docs/publish.md](docs/publish.md) (registry, refusals, size report, symbolication),
[docs/viewer.md](docs/viewer.md) (the viewer) and [docs/advanced.md](docs/advanced.md) (`nuib link`, `nuib unlink` and
the pairing file, for what `nuib dev` does not cover).

Commands: `dev`, `package` (which also reads the TypeScript contract and generates the typed facade, see
[The contract and the generated facade](#the-contract-and-the-generated-facade); `--variant release|dev`), `check`
(every pull request, never builds: [docs/check.md](docs/check.md)), `publish` (a versioned local registry:
[docs/publish.md](docs/publish.md)), and the advanced `link` and `unlink` ([docs/advanced.md](docs/advanced.md)).
Each command is one module under `src/commands/`; the platform steps of the pairing and `link` sit behind one
interface in `src/platform/` (`index.ts`), and the host build of `nuib dev ios|android` behind one in `src/host/`, one
file per platform (`ios.ts`, `android.ts`). Configuration, hashing, the contract model and reader, the emitters, the
manifest and the caches are shared modules (`src/config.ts`, `src/hash.ts`, `src/contract.ts`,
`src/contract-reader.ts`, `src/emit.ts`, `src/names.ts`, `src/manifest.ts`, `src/cache.ts`).

It ships compiled JavaScript in `dist/`, built by `bun run build` (also run by `prepack` and `test`); `nuib package` needs Bun. A React project that lists `nitro-ui-brownfield-cli` in its
`devDependencies` gets the `nuib` binary in `node_modules/.bin`.

## `nuib package`

```sh
cd examples/surfaces && nuib package       # every platform the brownfield key configures
nuib package --platform android --out dist   # one platform, another output directory
```

| Option | Default | |
| --- | --- | --- |
| `--platform ios\|android\|all` | the platforms with a section in the key | what to package |
| `--variant release\|dev` | `release` | which artifact (below); both platforms have both variants |
| `--out <dir>` | `<project>/.nuib/out`, or `<project>/.nuib/out-dev` for `dev` | artifacts and `manifest.json` only. An existing directory must be empty or carry the `.nuib-out` marker `nuib package` writes on first use (directories under `<project>/.nuib/` are always accepted) |
| `--cache-dir <dir>` | `<project>/.nuib/cache` | the three caches, work files and logs; must be outside `--out` |
| `--project <dir>` | current directory | the React project |
| `--ios-slices simulator,device` | both | arm64 only; there is no x86_64 simulator slice |
| `--android-abis <list>` | `arm64-v8a` | |
| `--ios-no-export-list` | off | export every symbol of the iOS binary (diagnostics; part of the engine key) |
| `--plan` | off | print the run as JSON on stdout (resolved tools, source directories, Gradle and xcodebuild command lines with their environment, outputs) and build nothing; it runs `nitro-ui prepare` first |

`<project>/.nuib/` writes a `.gitignore` of its own, so outputs and caches never reach git.

What it writes:

```
<out>/manifest.json
<out>/ios/<name>/Package.swift                        SwiftPM wrapper: one binaryTarget, one product <name>
<out>/ios/<name>/<name>.xcframework                    dynamic, ios-arm64 and ios-arm64-simulator; module <name>
<out>/android/maven/<group>/<artifact>/<version>/      AAR and POM (a file:// Maven repository)
<out>/symbols/ios/<slice>/<name>.framework.dSYM        debug symbols of each iOS slice (beside the artifact)
<out>/symbols/android/<abi>/*.so                       the unstripped libraries of each ABI
<out>/symbols/<platform>/main.hbc.map, main.js         source map of the app bytecode, and the JS it maps to
```

### Strip and symbols

The binaries inside the artifact are stripped, and what a crash report needs is written beside it, never inside it,
outside the linked binary:

| | Inside the artifact | Beside it, under `<out>/symbols/` | Tied by (in the manifest) |
| --- | --- | --- | --- |
| iOS | the framework binary after `strip -x` (local symbols removed; the exported facade symbols and `nuib_make_engine` stay): about 15.3 → 10.4 MB per slice | the slice's dSYM, from the same Xcode build; the framework cache keeps it, so a cache hit still has it | Mach-O UUID per slice, `platforms.ios.symbols.slices` |
| Android | every `.so` as AGP strips it (`stripReleaseDebugSymbols`): libNitroUIRuntime 132 → 12.5 MB, libhermesvm 91.6 → 3.5 MB | the unstripped `.so` of each ABI from the same Gradle run, with DWARF; a prebuilt library whose debug info names only another machine's paths (fbjni today) is not copied here, and the log names it | GNU build id per library, `platforms.android.symbols.abis` |
| JS | `main.hbc` (Hermes bytecode, compiled `-O -g0`) | `main.hbc.map` (bytecode offset → line and column of the bundled app JS) and that `main.js` | SHA-256 of the bytecode; the framework fingerprint |

The React framework is compiled to C, so its frames are native frames and the dSYM or the unstripped `.so` reads
them. The bytecode map is regenerated by recompiling the app JS with the bundler's own split and the same flags, and is
kept only when the bytecode comes out byte-identical to the packaged one; otherwise the manifest says why there is no
map. It maps to the bundled JS, whose `//#region <file>` markers name the source file; the exact source line needs a
map from the bundler itself. How to symbolicate: [docs/publish.md](docs/publish.md#symbolicate).

Each platform ends with a leak check over the artifact and its `symbols/`: a path of the build machine (its home and
temporary directories, the project's path, and the substrings in `ARTIFACT_LEAK_FORBID`) fails the release variant
and is a warning for dev. The compiles map the home directory to `~` and the workspace to `.`, so a finding is a
regression to fix, not a file to remove by hand.

How a native app consumes them:

- **iOS:** add `<out>/ios/<name>` as a local package (Xcode: Add Package Dependencies → Add Local, or
  `.package(path:)`), link the product `<name>`, then `import <name>`. Xcode embeds the dynamic framework itself.
  There is no C++ setting, no search path and no script phase.
- **Android:** add `maven { url = uri("<out>/android/maven") }` and
  `implementation("<group>:<artifact>:<version>")`, and `ndk { abiFilters += "arm64-v8a" }` in `defaultConfig`: the
  AAR's native libraries are arm64-v8a only, while Cronet (from its POM) brings other ABIs, so without the filter a
  device whose primary ABI is another one crashes at the first `configure` (`nuib package` prints this notice with the
  ABIs it built). The generated facade is in package `<group>.<name in lower case>`, the base API in
  `nitroui.brownfield`.

Packaging also runs the leak barriers and fails when they find a leak:

- iOS: `nitro-ui-brownfield/scripts/check-facade-interface.sh` on the XCFramework (its interface holds the base
  API and the generated types);
- Android: the API dump and `check-api-leaks.sh`, inside `package-android.sh`: once for the library's packages
  (compared with the committed dump) and once for the generated package, with an empty allow-list. The dev
  variant's library dump is compared without its development package (`nitroui.brownfield.development`, internal
  classes only the dev variant has); the leak check runs on all of it.

### Variants: `release` and `dev`

One project, two artifacts with the same name (Android: the same Maven coordinates), the same public API (the
facade's `.swiftinterface` is identical byte for byte; the Android API dump is identical outside the dev-only
`nitroui.brownfield.development` package) and the same embedded release content (`main.hbc` and the compiled
framework):

| | `release` (default) | `dev` |
| --- | --- | --- |
| Who uses it | the native app, in every configuration, Debug included | someone who wants Fast Refresh inside the real app |
| How the app gets it | its normal dependency | `nuib dev ios\|android` (for the run), `nuib link --dev <app>`, or a development build the app's CI publishes |
| At launch | the embedded content | the dev server it recorded (`http://localhost:<dev.port>`) or a pairing; the embedded content when the server does not answer |
| Contains | facade, engine, content | the same plus NitroUIDev and the library's development loading |
| Network | never | only that dev server |
| Engine key | `variant: release` | `variant: dev` (iOS: a separate engine cache entry; Android: the native build tree has one location, and the other variant's tree is kept aside and restored, so alternating variants compiles each engine once) |
| Variant marker | `Info.plist` `NitroUIBrownfieldVariant` / AAR asset `nitro-ui-brownfield/variant` = `release` | the same = `dev` |
| Dev server URL | none | `Info.plist` `NitroUIBrownfieldDevServerURL` / AAR asset `nitro-ui-brownfield/dev-server` = `http://localhost:<dev.port>` (8081 by default; `nuib dev --port` records its own port) |
| Size | baseline | iOS simulator slice about +0.7 MB unstripped; Android AAR (arm64-v8a) +297 KB, `libNitroUIRuntime.so` +289 KB |

The variant cannot follow the app's Debug/Release configuration: SwiftPM cannot pick a binary target by
configuration, so it is a separate artifact the app is pointed at. Both are built in the Release
configuration (Hermes, the engine's C and C++ and the content are the release ones, `-Os -DNDEBUG`); the dev variant
adds `SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) DEBUG`, the condition NitroUIDev and the library's
development code compile under, and adds NitroUIDev to the core (`scripts/ios/binary-package.swift` reads
`variant.txt`). `$(inherited)` matters: SwiftPM passes package traits through that setting.

On Android both variants build the release build type. The packaging build (`-PbrownfieldVariant=dev`,
`nitro-ui-brownfield/android/packaging/build.gradle.kts`) gives the runtime's release build what
nitro-ui-runtime gives only its debug build: nitro-ui-dev's Kotlin and its native module
(`-DNITRO_UI_DEV_TOOLS=ON`); the library module compiles its development loading (`android/src/development`).
The AAR records its variant in the asset `nitro-ui-brownfield/variant`, which `nuib dev android` and the pairing
read from the installed APK, and the dev AAR its dev server in `nitro-ui-brownfield/dev-server`
(`-PbrownfieldDevServer`). `package-android.sh` refuses a release AAR with development classes or a dev server asset,
and a dev AAR without them.

### Where the steps come from

- **iOS:** the steps of the standalone `scripts/package-ios.sh` are folded in here (`src/ios.ts`), so each layer can come
  from its cache. It still uses the library's `scripts/ios/binary-package.swift` manifest and its barrier script.
  `package-ios.sh` is kept as it was, for reference; `nuib package` does not call it.
- **Android:** `nuib package` calls the library's `scripts/package-android.sh`. It sets `REPOSITORY`, `ABIS`, `GROUP`,
  `ARTIFACT` and `VERSION` from the key, `VARIANT`, and `SKIP_PREPARE=1`. It also passes `GRADLEW`, the Gradle wrapper nitro-ui-cli
  ships for the Android projects it creates (`android/project/gradlew`, resolved from the project like every Nitro UI
  package, so it exists wherever `nuib package` runs), and `BUILD_DIRECTORY` (`<cache>/android/packaging`), where the
  packaging build writes its build directories and Gradle project cache instead of inside the installed library.
- **Installed, not this repository:** every path comes from the project: nitro-ui-cli, the library and the Nitro UI
  packages by Node's lookup of their names from the project (hoisted or Bun's isolated layout), outputs and caches
  under `<project>/.nuib`. `nuib package --plan` prints them, with the Gradle and xcodebuild command lines, as JSON and
  builds nothing. Nitro UI's `prepare` prepares a platform only when `app.json`'s `ios.project` or `android.project`
  names an existing directory: point them at the native apps' projects (`nuib package` says so when one is missing). `src/commands/package.ts` does not pass the
  variant to the Android step; it reaches it through `requestedVariant()` in `src/variant.ts`.

### Images

- **Android:** packaged. The Gradle bundle task turns them into AAR resources.
- **iOS:** not packaged. `nuib package` stops with an error when the project has bundled images. The renderer loads
  them with `UIImage(named:in: nil)`, which reads the app's main bundle only
  (`nitro-ui-renderer/Sources/NitroUIRenderer/Components/Image/BundledImage.swift`). An asset catalog inside
  the framework would never be found. The fix belongs in the renderer.

### Contracts (`nitro-ui-brownfield-contract`)

A project can declare typed two-way contracts with the `nitro-ui-brownfield-contract` library. There is no
configuration key and no option: a project has contracts when `nitro-ui-brownfield-contract` resolves from the project
(Node's lookup of the name), the project's own `package.json` declares it in `dependencies` or `optionalDependencies`
(where `nitro-ui prepare` looks for the Nitro modules it lists), and it has files matching `src/**/*.contract.ts`
(`node_modules` and dot directories are not searched). `src/contracts/` implements it.

- **Neither:** nothing about contracts runs or is printed, and the run is the same as before contracts existed. A
  library that resolves but is not declared (hoisted, or a development dependency) counts as no library.
- **The library without a contract file:** nothing runs, and one line says so.
- **Contract files without the library:** an error that names the package to add to the project's dependencies; when
  the library resolves but is not declared, the error says to declare it in the project's dependencies.
- **Both:** before nitro-ui prepare and any native build, `nuib package`:
  1. reads the contracts with the generator of the library installed in the project (its `./generator` entry, loaded
     from the project: the CLI does not depend on the library). A diagnostic stops the run with the generator's own
     lines (`file:line:column: CODE (rule N): …`);
  2. checks every type name the contract set declares (each contract and each named type it reaches) and every type
     the generator writes for a contract (`<Contract>Provider`, `<Contract>Consumer`, `<Contract>Functions`) against the
     entry type (`brownfield.name`), the base API types and the words the iOS facade barrier refuses in a public
     interface (read from the library's `scripts/check-facade-interface.sh` itself); a collision stops the run before
     anything is written;
  3. writes the generated code with the library's own command (`nitro-ui-contract generate`, the package's `bin`),
     which keeps its rules about what it may overwrite: a generated file that was edited by hand stops the run with
     the command's own message;
  4. reads the surfaces and checks the contract type names against the types generated for them (a surface and the
     named types of its props), so neither a contract nor a surface can take the other's name.

  Where the generated code goes: the Nitro specs, the Swift and the Kotlin into the installed library's
  `generated/specs`, `generated/swift` and `generated/kotlin` (through `node_modules/nitro-ui-brownfield-contract`,
  which is a link into the workspace package when the library is a workspace package), and the TypeScript half into
  `<project>/src/contracts/generated`, the location the library's README gives for apps.

  The manifest lists each contract in `contract.channels` with the hash the generator gives it, and
  `toolchain.contractGenerator` names the library version and the generator's canonical-form and emitter versions.
  Both binaries carry the contract library and the project's generated code. On iOS they compile into the binary's
  one public module (`brownfield.name`): the app imports that module and finds `Contracts`, `ContractError` and every
  generated contract type there. The binary manifest compiles the library's runtime, its binding to the base and the
  generated Swift into the facade target, and the library's Nitro core from its own targets; its autolinking
  registers it when the binary loads. On Android the packaging build compiles the library as its fourth Gradle
  project: the runtime and the generated types are in the AAR, package `nitroui.brownfield.contract`, the module's
  C++ joins `libNitroUIRuntime.so` as `nitro-ui prepare` wires it, and the library's consumer keep rules are merged
  into the AAR, so a minified app keeps what the runtime finds by name. The Android runtime binds to the base at the
  first entry into the library, on the main thread, finding its binding by name: there is no manifest provider, and
  providing before `configure` works. A first entry off the main thread binds nothing: a sync call fails with
  `WrongThread` and the next main-thread entry binds, while a Promise member, a member with no answer and
  `addListener` are posted to the main thread and bind there. The copy of the library `nitro-ui prepare` lists must be
  the one the generator wrote into; with two copies in the project the run stops and names both.
  `src/platform/contract-module.ts` decides what each binary does with the module.

  A project that has the library and no contract file gets binaries with nothing of the library: there is no
  generated code to compile. iOS does not link the module; Android removes it from the prepared `packages.json`,
  `modules.cmake` and `NitroUIAppOnLoad.cpp` before the packaging build reads them (the next `nitro-ui prepare`
  writes them back). When the project has contracts and `nitro-ui prepare` listed no module of the library, the run
  stops on both platforms instead of packaging none of their code.

  One install of the library holds the generated code of one app: the generator and `nitro-ui prepare` write into the
  library's own folder. In a workspace with several apps that use contracts, give each app its own copy of the
  library; two apps that share one install overwrite each other's generated code.

Nothing the generator writes is committed; add `src/contracts/generated` to the project's `.gitignore`. The
TypeScript half there imports the specs written into the installed library in `node_modules`, so committing it alone
would not help. A fresh checkout therefore has no generated code, and app code that imports `src/contracts/generated`
does not type-check until something generates it: run `nuib package`, or the generator command that
`nuib package --plan` prints, before `nuib check`, in CI as well.

`nuib package --plan` reads and checks the contracts as the run does, prints the generator command and runs the
generator's check mode: it reports on stderr whether the generated code on disk is up to date (`contracts are not up
to date` and the files) and writes nothing. `nuib check` does the same; see [docs/check.md](docs/check.md).
`nuib dev ios|android` (with or without `--viewer`) and `nuib link` package through the same code, so they generate
the same way. `nuib dev` without a platform only starts the dev server: it does not package and does not run the
generator, so run `nuib package` (or `nuib dev ios|android`) once after a contract changes.

The library's public Swift and Kotlin types (`Contracts`, `Contract`, `Provision`, …, `CONTRACT_API_TYPES` in
`src/names.ts`) are refused as surface names in every project, with or without contracts.

## `nuib dev`

```sh
nuib dev                          # the dev server only (port: --port, else dev.port, else 8081)
nuib dev ios                      # the host app of brownfield.hosts.ios on the booted simulator
nuib dev android                  # the host app of brownfield.hosts.android on the running emulator
nuib dev ios --viewer             # the viewer app instead of the host (android too)
nuib dev ios --device "<name>"    # when several simulators are booted (UDID or name; Android: the serial)
```

`nuib dev` runs Nitro UI's dev server for the project (`nitro-ui start` with `NITRO_DEV_SERVER_URL`), in the
foreground: its terminal keys work (`r` reload, `m` developer menu, `q` quit). On its own it opens nothing.

`nuib dev ios` and `nuib dev android` open the host app with the project live inside it, in this order:

1. pick the simulator or emulator (`--device` when several run), and check the host: its project or Gradle build
   at `hosts.<platform>`, the iOS scheme (`hosts.ios.scheme`, else the project's only shared scheme, read from
   `xcshareddata/xcschemes` without resolving packages, else `xcodebuild -list`), the Android wrapper; all of it
   before anything is built, so a wrong path or an ambiguous scheme stops the command at once;
2. package the dev variant for it (iOS: simulator slice; Android: arm64-v8a), recording `http://localhost:<port>`;
   the engine, facade and framework caches skip what did not change (seconds after the first run);
3. point the host at it, as `nuib link --dev` does (recorded in `.nuib/links.json` with this process's id);
4. build the host: iOS `xcodebuild -workspace <App>.xcodeproj/project.xcworkspace -scheme <scheme> -configuration
   Debug -destination id=<udid>` (derived data under `.nuib/cache/host/ios/`; the scheme from step 1, the artifact's
   own package scheme left out); Android `<host>/gradlew :<module>:assembleDebug`
   (module `app` unless `hosts.android.module`). The build must embed the dev variant, or the command stops;
5. install it, unless the same build (SHA-256 of the app) is installed on that device already;
6. Android: `adb reverse tcp:<port> tcp:<port>`;
7. start the dev server, unless one already answers on the port (its first line then says the app is being opened);
8. launch the app (bundle id from the build settings; Android application id from `output-metadata.json`).

The command stays in the foreground with the server. When it ends (`q`, Ctrl-C, SIGTERM, SIGHUP, or a crash of the
command at any step) it points the host back at its published dependency, as `nuib unlink` does; the installed app
keeps the dev build. When a server already answered on the port, the command points the host back right after the
launch and ends. A link left by a `nuib dev` that was killed (`kill -9`) is undone by the next `nuib dev`. Without
`hosts.<platform>` the command stops and names the field to add.

`--viewer` opens the viewer instead ([docs/viewer.md](docs/viewer.md)): a small app built with the project's dev
artifact that lists its surfaces and opens each one with props from a generated form; it is built once per engine
hash and template, then reused. It needs no `hosts`.

### First run and common cases

- **Fresh checkout.** `nuib dev ios` needs the dependencies installed (`bun install`) and a booted simulator; it
  packages the dev variant itself (a few minutes on a cold cache, seconds after). The host is checked before that
  (step 1). A host that declares the artifact as a local Swift package whose directory does not exist yet (the
  example hosts point at `<react project>/.nuib/out/ios/<name>`) needs `nuib package --platform ios` once, which
  creates it; set `hosts.ios.scheme` when the project has no shared scheme, since `xcodebuild -list` cannot list
  schemes while that package is missing. Android needs the host's Gradle wrapper and a running emulator.
- **Several simulators or emulators.** With more than one booted, the command stops before building and lists them
  (`4 simulators are booted (…): pass --device <udid>`). Pass `--device` with a UDID or name (iOS) or a serial
  (Android, `adb devices`).
- **The dev variant without a server (the notice).** After `nuib dev ios|android` ends, the installed app keeps the dev
  build. Open it from the home screen (or `xcrun simctl launch <udid> <bundle id>`, `adb shell am start` on Android)
  with no server running: it boots its embedded content at once and shows "The dev server localhost:<port> did not
  answer: <cause>. Showing the app's embedded content." with Retry and Dismiss. Start `nuib dev` and press Retry to
  connect.
- **Launch arguments for measuring.** The library logs `[brownfield] stage=<stage> ms=<ms>` and the dev loading's
  lines (`dev server … answered the probe in … ms`). iOS: the dev variant (and a Debug source build) always logs; the
  release variant logs with the launch argument `-BrownfieldLogging YES`, whatever the host's configuration (so release
  timings can be measured on a Debug host). Android: a debuggable host app logs; another one after
  `adb shell setprop log.tag.brownfield DEBUG`. Read
  them with `xcrun simctl spawn <udid> log show --predicate 'eventMessage CONTAINS "[brownfield]"'` or
  `adb logcat -s brownfield`.

Removed: `--attach`, `--unpair`, `--no-server`, `--app` and `--url` (pairing is no longer a step: the dev variant
records its server; the pairing file stays as an override, [docs/advanced.md](docs/advanced.md)), `--no-viewer` (the
viewer is opt-in) and `--platform` (name the platform: `nuib dev ios`). `--viewer-device` is still accepted as
`--device`. Physical devices are not part of this flow.

## `nuib link`, `nuib unlink` and pairing (advanced)

For what `nuib dev ios|android` does not cover (another port or machine, a physical device, an unpublished release
build in a native developer's app), see [docs/advanced.md](docs/advanced.md). While a link is recorded,
`nuib package --variant release` and `nuib publish` refuse and exit 1.

## The contract and the generated facade

Steps 1 and 2 of the pipeline: `nuib package` reads the contract from the TypeScript sources and generates
the typed surfaces of the facade as Swift and Kotlin source, compiled into the artifact.

### Reading the contract (`src/contract-reader.ts`)

- **Where.** Every call of the library's `registerSurface` in the project's own sources (the files of its
  `tsconfig.json`, without declaration files or `node_modules`). A function of the same name that is not the
  library's is ignored.
- **The name** must be a string literal, unique in the project, and must not take the name of a base API type
  (`SurfaceDescriptor`, `BootPolicy`, …, `src/names.ts`), of a public type of the contract library (`Contracts`,
  `Provision`, …, `CONTRACT_API_TYPES`) or of the artifact.
- **The props** come from the type argument (`registerSurface<PointsHistoryProps>('PointsHistory', PointsHistory)`)
  when there is one, otherwise from the component's first parameter; a component without parameters has no props.
  They are resolved with the TypeScript compiler API: TypeScript 6.0 from `@ts-morph/common` (the one Nitrogen
  uses), because TypeScript 7, which the example projects type-check with, ships no stable compiler API.

| Admitted (what fits in JSON) | Generated as (Swift / Kotlin) |
| --- | --- |
| `string`, `number`, `boolean` | `String` / `String`, `Double` / `Double`, `Bool` / `Boolean` |
| a union of string literals (`'lastMonth' \| 'all'`), also a single literal | a nested enum named after its type alias, else after the property (`Filter`); cases `lastMonth` / `LAST_MONTH` |
| an object (interface or type literal) of admitted properties | a nested value type named after its interface or alias, else after the property: `struct` / `data class` |
| an array (`T[]`, `Array<T>`, `readonly T[]`) of an admitted type | `[T]` / `List<T>` |
| an optional property (`x?: T`, or `x: T \| undefined`) | a parameter with a default value, `nil` / `null`, left out of the props when absent |

Rejected, each with `file:line:column: surface "<name>", property "<path>": <reason>` (every problem is listed, not
only the first): functions; `Date`, `Map`, `Record` and other built-in or index-signature types; class instances;
`null`; `any`, `unknown` and anything that does not resolve (an unresolved import is `any`); unions that are not
only string literals (`string | number`, `1 | 2`); number literals; tuples; `bigint`; recursive types; prop names
that are not identifiers; literals with no identifier (`''`) or whose case names collide; two different nested
types with one name in a surface; literals or surface names with a lone UTF-16 surrogate; and the names the
generated code uses itself (`src/names.ts`, `reservedPropName`):

- any prop: `_`, and the base API's type names (`SurfaceViewController`, `SurfaceDescriptor`, …);
- a surface's own props: `context` (the Kotlin `view` factory takes a `context`), `props`, `put`, `buildMap`,
  `makeSurfaceDescriptor`;
- a nested object's properties: `self`, `init`, `Type`, `Protocol`, `object`, `surfaceValue` (Swift), and `toJson`,
  `put`, `buildMap`, `size`, `keys`, `values`, `entries` (Kotlin);
- type names `Self`, `Type` and `Protocol`.

`nuib check` refuses the same, so these never reach xcodebuild or Gradle. Literals are written with each language's
own escapes (Swift `\u{…}`, Kotlin `\$`), so `'$USD'` or a control character in a literal is fine.

The TypeScript side checks a looser rule while typing: `registerSurface<P extends JsonProps<P>>` in
`nitro-ui-brownfield` accepts interfaces and refuses functions, `Date` and class instances in the editor.

### The contract model (`src/contract.ts`)

A data structure independent of the output languages, `nuib.contract/1`: surfaces sorted by name, each with its
props in declaration order; a prop has a name, `optional` and a type (`string`, `number`, `boolean`, `enum` with its
name and values, `object` with its name and properties, `array` with its element). `channels` lists the project's
contracts (see [Contracts](#contracts-nitro-ui-brownfield-contract)), sorted by name, each as `{ "name", "hash" }`
with the hash the contract library's generator gives it; it is empty for a project without contracts.

### What is generated (`src/emit.ts`)

Per surface, one type named after it (`points-history` becomes `PointsHistory`) with:

| | Swift | Kotlin |
| --- | --- | --- |
| registered name | `PointsHistory.name` | `PointsHistory.NAME` |
| props for `updateProps` | `PointsHistory.props(userId:filter:)` → `SurfaceProps` | `PointsHistory.props(userId = …)` → `Map<String, Any?>` |
| descriptor (new id) | `PointsHistory.descriptor(userId:filter:)` | `PointsHistory.descriptor(userId = …)` |
| full screen | `PointsHistory.viewController(userId: "42", filter: .lastMonth)` | `PointsHistory.fragment(userId = "42", filter = PointsHistory.Filter.LAST_MONTH)` |
| embedded | `PointsHistory.view(userId: "42")` | `PointsHistory.view(context, userId = "42")` |

Parameters follow the props' declaration order; optional props default to `nil`/`null`. Every factory builds the
existing descriptor (`{"v":1,"id","name","props"}`) through the base API's by-name constructor, so saving and
restoring a surface (process death included) is unchanged. A descriptor the base API refuses (props over 16 KB, a
number that is not finite) is a programmer error: Swift stops with `preconditionFailure`, Kotlin throws
`IllegalArgumentException` (the base API's own behaviour).

Plus the entry type named after the artifact: `<name>.start(policy:)` (Swift) / `<name>.start(application, policy)`
(Kotlin) boots with the content packaged in the artifact, and `<name>.surfaces` is the typed catalogue, a list of
the enum `<name>.Surface` (`.pointsHistory` / `POINTS_HISTORY`, with the registered name).

Golden files for a small fixture contract: `test/golden/ShopReact+Surfaces.swift` and `test/golden/ShopReact.kt`.

### Where it is compiled, and the module names

- **iOS.** The generated Swift is compiled **into the facade module**, next to the hand-written base API, so the
  app needs one `import`. The facade module, the framework, the XCFramework, the SwiftPM product and binary target
  are all named `brownfield.name`: `scripts/ios/binary-package.swift` reads it from `facade-name.txt` in the staging
  package, and compiles the core, whose sources say `import NitroBrownfield`, with
  `-module-alias NitroBrownfield=<name>`. Constant: the library's sources, the core module `NitroBrownfieldCore`, the C
  entry `nuib_make_engine`, and the module name of a source build (`Package.swift`), which stays `NitroBrownfield`.
- **Android.** The generated Kotlin is compiled **into the library module** of the AAR, in package
  `<android.group>.<name in lower case>` (`dev.nitroui.brownfield.delivery.hostui`), through the Gradle property
  `brownfieldGeneratedSources` that `package-android.sh` passes. Constant: the base API's package
  `nitroui.brownfield`, the AAR's coordinate rules and the committed API dump of the library's own packages.

## Configuration: the `brownfield` key

The key lives in the React project's `package.json` and is the only configuration.

```json
"brownfield": {
  "name": "ShopReact",
  "version": "0.1.0",
  "ios": { "minimum": "16.0" },
  "android": { "minSdk": 26, "group": "com.example", "artifact": "shop-react" },
  "modules": [],
  "registry": "../../build/nuib-registry",
  "dev": { "port": 8081 },
  "hosts": {
    "ios": { "path": "../ios-app", "scheme": "Shop", "configuration": "Debug" },
    "android": { "path": "../android-app", "module": "app" }
  }
}
```

| Field | Rule |
| --- | --- |
| `name` | identifier; the artifact's name: SwiftPM package, product, XCFramework and Swift module, the generated entry type (`<name>.start`, `<name>.surfaces`) on both platforms, the last part of the Kotlin package, and the manifest's artifact name. |
| `version` | semantic version; the Maven version and the manifest's. |
| `ios.minimum` | `"16.0"` or newer; the deployment target of the binary build and of the wrapper. |
| `android.minSdk` | integer ≥ 26. Recorded in the manifest. The AAR still declares the engine's own 26: the packaging Gradle build does not read this field yet. |
| `android.group`, `android.artifact` | Maven coordinate. |
| `modules` | optional engine modules. None exist yet: networking is always in the engine, so any name is refused. |
| `registry` | optional; the local registry directory of `nuib publish` and `nuib check`, relative to the project. |
| `dev.port` | optional; the dev server port, 1 to 65535 (default 8081). `nuib dev` serves on it and the dev variant records `http://localhost:<dev.port>`. |
| `hosts.ios` | optional; the iOS host app of `nuib dev ios`: a path (its directory or `.xcodeproj`, relative to the project), or `{"path", "scheme"?, "configuration"?}`. The scheme is needed when the project has several; the configuration defaults to Debug. |
| `hosts.android` | optional; the Android host app of `nuib dev android`: a path (its Gradle build directory or the one above it), or `{"path", "module"?}` (module `app` by default). The application id is read from the build. |

A platform section is needed only for a platform being packaged. A missing key, an unknown field or an invalid
value stops the run with a message that names the field and the file.

## The caches

| Layer | Key | Stored | A hit means |
| --- | --- | --- | --- |
| engine | engine hash (below) | iOS: `<cache>/engine/ios/<key>/` (staging package and Xcode DerivedData), with one marker per slice. Android: `<cache>/engine/android/engine.json`, a marker for the build tree `<project>/.nitro/android/{cxx,runtime-build}`. That tree's location is fixed by the runtime's Gradle project. When the key changes, the tree and its marker move to `<cache>/engine/android/trees/<key>/` and the new key's tree comes back from there if it was kept; one tree is kept aside (the release and dev engines differ: the dev one compiles nitro-ui-dev's native module). A tree without a marker (a failed build) is wiped. | Nothing of the engine compiles. |
| facade | SHA-256 of the generated source (per platform), with the contract key of a project with contracts | iOS: the generated Swift in the staging package's `facade/`, and its interface under `<engine entry>/facade/<slice>/<key>/`. Android: `<cache>/facade/android/src/` and a marker. | No Swift or Kotlin of the facade compiles. |
| framework object | the framework fingerprint, per slice/ABI; on iOS also the SHA-256 of the emitted `NitroUIFramework.c` | iOS: `<engine entry>/framework/<slice>/<fingerprint>/<facade key>/<C key>/`, the slice binary linked with the compiled framework and facade (the C key covers the bundler's `shermes` step, which no other key does). Android: `NitroUIFramework.c.o` in the engine tree; the marker records the last fingerprint per ABI. | iOS (with a facade hit): no `xcodebuild` at all. Android: ninja does not recompile the object. |
| content | none | `<cache>/content/` | Never a hit: the bytecode and assets are rebuilt every run. |

The framework entry sits under its engine entry. A new engine therefore means a new framework object, which is
compiled against that engine's Hermes headers.

**The facade key is the hash of the generated bytes,** not of the contract alone: it changes with the contract, the
artifact name and the emitter, and with nothing else. Source locations are not in the contract model, so moving a
component or adding a comment changes neither. A facade miss compiles Swift only on iOS (the facade module and the
core's Swift that imports it) and the library's Kotlin on Android; it never compiles the engine's C or C++. An
app-only change with the same contract and the same framework exports therefore still rebuilds only the content.

**With contracts, both facade keys also cover the contract key:** the library version, the generator's versions and
the SHA-256 of every generated spec, Swift and Kotlin file as the generator's manifest lists them. An edit of a
contract leaves the surfaces' Swift and Kotlin as they were, so without it the second run would reuse the first run's
facade and framework binary (on iOS, a framework hit starts no `xcodebuild`) next to a bundle built from the new
contract. A project without contracts keeps the facade keys it had.

Each run prints, per layer and slice or ABI, `HIT` or `MISS`, the key (first 16 characters), the time and the compile
steps that ran. The same report goes to `<cache>/last-run.json`.

### What the engine hash covers (`src/hash.ts`)

SHA-256 over sorted `label<TAB>digest` lines:

- **Schema and platform.** `setting schema` (bumped when these rules change) and `setting platform`.
- **Packages, through the prepared tree.**
  - iOS: every entry of `<project>/.nitro/native/`.
  - Android: every package in `<project>/.nitro/android/packages.json`, plus the project's Nitro modules.
  - Both: `nitro-ui-brownfield` and `nitro-ui-cli`.

  Directories are walked through symlinks. A directory that resolves inside `node_modules` is an installed package
  and counts as `name@version` only (Hermes). A workspace package counts by its version and by the content of its
  native sources. Native sources are:
  - both platforms: `.h .hpp .hh .c .cc .cpp .cxx .inc .def .s .S .modulemap .cmake .in .sh` and `CMakeLists.txt`;
  - iOS adds `.swift .m .mm`;
  - Android adds `.kt .java .kts .gradle .pro .properties` and `AndroidManifest.xml`.

  Skipped: `node_modules`, `build`, `.build`, `.gradle`, `.cxx`, `.nitro`, test and example directories, and the
  other platform's directories (`android` for iOS; `ios` and `apple` for Android). JS and TS are never hashed.
  For a project with contracts, the folders of the contract library that hold generated code (`generated/` and
  `nitrogen/generated/`, by real path) are skipped too, however a root reaches them: they change with every
  contract edit and the contract key in the facade keys covers them. An installed library counts as `name@version`
  anyway; the exclusion makes a workspace library, walked file by file, count the same way. So a contract edit is an
  engine hit: on iOS the run reuses the engine entry's DerivedData and recompiles what the edit changed (measured
  with an installed library: 16 to 38 s of linking per slice, against about 113 s on a cold cache); on
  Android it recompiles the changed objects in the cached engine tree.
- **Generated files (Android).** `config.cmake`, `modules.cmake`, `NitroUIAppOnLoad.*`, `packages.json` and the
  generated `kotlin/` tree, plus the Gradle wrapper properties.
- **Settings.**
  - iOS: minimum OS, facade module name, export list on or off, `arm64`, the variant (`release` or `dev`), the `xcodebuild -version` text and
    `swift --version`.
  - Android: ABIs, NDK, AGP, Kotlin, Gradle and Java versions.

Checkout paths (the workspace root and the home directory) are replaced by `<root>` before hashing, so the key
does not depend on where the repository lives.

The rules, pinned by `test/hash.test.ts`:

- The key **does not change** when app code, framework JS (`src/**`) or the app's own `package.json` changes.
- It **changes** when a native source changes, when a Nitro UI package version changes (workspace or
  installed), or when a build setting changes.

### Framework fingerprint

The fingerprint is SHA-256 of the framework JS, computed by the bundler (`splitStaticFramework`). `nuib` takes it
from the framework's C (`NitroUIFramework.c`, the one 64-hex string in `s_ascii_pool`) and requires the app bytecode,
which checks it at start (`framework?.id !== "<fingerprint>"`), to carry that exact string, so it is the id of the
framework actually built with this content. It changes whenever the app starts using a framework export it did
not use before, including `react`'s own.

## `nuib check` and `nuib publish`

`nuib check` runs on every pull request without building: types, contract, the contract diff against the last
published manifest, the version proposal and policy, sizes. See [docs/check.md](docs/check.md).

`nuib publish` copies what `nuib package` wrote into a versioned local registry directory (`brownfield.registry` or
`--registry`; no network, no credentials): the XCFramework as a zip with its SwiftPM checksum and a `Package.swift`,
the AAR and POM in a Maven layout, the manifest, the symbols, the source maps and a size report per layer and
slice/ABI with the difference from the previous version. It refuses a version that is already published (unless
`--force`) and a version the check policy rejects. With a registry configured, `nuib check` compares with the last
published manifest by default. See [docs/publish.md](docs/publish.md).

## `nuib patches`

This preview needs changes that Nitro UI does not have yet. They ship inside `nuib` as patch files against the exact
npm tarballs, and `nuib patches` applies them to your app through Bun's `patchedDependencies`:

```
nuib patches install [--dry-run] [--no-install] [--app <dir>]
nuib patches verify  [--app <dir>]
nuib patches undo    [--dry-run] [--no-install] [--app <dir>]
nuib patches status  [--app <dir>]
```

- `install` refuses to write anything unless every patched package is installed at exactly the supported version,
  refuses to overwrite a patch of yours, copies the patch files to `patches/nuib/`, adds one `patchedDependencies`
  entry per package to the root `package.json` (every other byte stays as it was), runs `bun install` and checks the
  patched files by hash. A second run changes nothing.
- `verify` is read-only and reports through its exit code: 0 installed and verified, 3 not installed, 4 partially
  applied, 5 wrong version, 6 `package.json`, `patches/nuib/` and `patches/nuib/state.json` disagree, 7 run
  `nitro-ui prepare --clean`. `status` prints the same report and always exits 0.
- `undo` removes exactly what `install` added, runs `bun install` and checks that the packages are original.

After `install` or `undo`, run `nitro-ui prepare --clean`. Commit `package.json`, `bun.lock` and `patches/nuib/`, so a
teammate's plain `bun install` applies the same patches. Bun only. The details, every failure message and the state
file are in [src/patches/README.md](src/patches/README.md).

## `manifest.json` (schema `nuib.manifest/6`)

Nothing reads the manifest at run time: it is CI memory. Version 2 replaced the names-only contract of
version 1 with the typed contract, added the facade keys and names the public module and package. Version 3
adds `artifact.variant` (`release` or `dev`). Version 4: binaries are stripped, so `binary` and the Android
libraries are stripped sizes; `platforms.*.symbols` ties the debug files to the binaries; `binaryUnstripped`,
`runtimeLibraryUnstripped`, `frameworkCode`, `facadeCode` and `facadeClasses` let the size report split by layer.
Version 5 (close-out): `files`, the SHA-256 of every file of the packaged artifacts (the XCFramework, the Maven
version directory) by path relative to the output directory. Version 6 is version 5 with two fields renamed:
`nitroUIVersion` and `toolchain.nuib`. `nuib check` and `nuib publish` read version 6 only: a manifest in any other
format is refused with a message that says to package again with `nuib package`. `nuib publish` compares the file
hashes with the files before publishing them.

`nuib package` writes the manifest last: it removes the previous one first, builds each platform in
`<out>/.nuib-staging/<platform>/` and moves a platform's output into place only after its build, its checks and its
leak barrier passed. A failed run therefore leaves no manifest, and `nuib publish` refuses the output.

```json
{
  "schema": "nuib.manifest/6",
  "artifact": { "name": "HostUI", "version": "0.1.0", "variant": "release" },
  "nitroUIVersion": "0.0.1-alpha.17",
  "hashes": {
    "contract": "<sha256 of the contract: names and props schema>",
    "ios": { "engine": "<engine hash>", "framework": "<fingerprint>", "facade": "<sha256 of the generated Swift>" },
    "android": { "engine": "<engine hash>", "framework": "<fingerprint>", "facade": "<sha256 of the generated Kotlin>" }
  },
  "contract": {
    "schema": "nuib.contract/1",
    "surfaces": [
      { "name": "Cart", "props": [{ "name": "label", "optional": false, "type": { "kind": "string" } }] },
      { "name": "Wizard", "props": [] }
    ],
    "channels": [{ "name": "Orders", "hash": "<sha256 the contract generator gives the contract>" }]
  },
  "nativeModules": [{ "name": "NitroBrownfieldCore", "package": "nitro-ui-brownfield", "version": "0.0.1-alpha.17" }],
  "platforms": {
    "ios": {
      "minimum": "16.0", "module": "HostUI", "swiftPackage": "ios/HostUI",
      "slices": { "ios-arm64-simulator": { "binary": 0, "binaryUnstripped": 0, "frameworkObject": 0, "frameworkCode": 0, "facadeCode": 0, "bytecode": 0, "interface": 0 } },
      "symbols": {
        "slices": { "ios-arm64-simulator": { "uuid": "DA293DE6-…", "dsym": "symbols/ios/ios-arm64-simulator/HostUI.framework.dSYM" } },
        "sourceMap": { "status": "written", "path": "symbols/ios/main.hbc.map", "bundle": "symbols/ios/main.js", "bytecodeSha256": "<sha256 of main.hbc>" }
      }
    },
    "android": {
      "minSdk": 26, "coordinate": "group:artifact:version", "package": "group.hostui", "repository": "android/maven", "aar": 0, "facadeClasses": 0,
      "abis": { "arm64-v8a": { "runtimeLibrary": 0, "runtimeLibraryUnstripped": 0, "frameworkObject": 0, "frameworkCode": 0, "bytecode": 0, "libraries": 0 } },
      "symbols": {
        "abis": { "arm64-v8a": { "libNitroUIRuntime.so": { "buildId": "c5755d88…", "path": "symbols/android/arm64-v8a/libNitroUIRuntime.so", "debugInfo": true } } },
        "sourceMap": { "status": "unavailable", "reason": "<why, when there is no map>" }
      }
    }
  },
  "toolchain": { "bun": "", "nuib": "", "hermes": "", "xcode": "", "swift": "", "ndk": "", "agp": "", "kotlin": "", "gradle": "", "java": "" },
  "files": { "ios/<name>/<name>.xcframework/ios-arm64/<name>.framework/<name>": "<sha256>", "android/maven/<group path>/<artifact>/<version>/<artifact>-<version>.aar": "<sha256>" }
}
```

- **`hashes`.** Engine, framework fingerprint and facade key per platform, and one contract hash.
- **`platforms.*` sizes** are in bytes per slice or ABI, as shipped (stripped) unless the name says otherwise:
  - `binary`: the linked iOS framework (engine plus framework), stripped; `binaryUnstripped` before `strip -x`;
  - `runtimeLibrary`: `libNitroUIRuntime.so` (the same on Android), as AGP strips it; `runtimeLibraryUnstripped`;
  - `frameworkObject`: the compiled framework object before linking, debug info included;
  - `frameworkCode`, `facadeCode`: code and data (no debug info) of the framework object and of the facade's objects;
  - `facadeClasses`: the generated facade's classes in the AAR's `classes.jar`;
  - `bytecode`: the content;
  - `libraries`: the other `.so` files;
  - `interface`: the facade's `.swiftinterface`.
- **`platforms.*.symbols`.** The UUID of each iOS slice and its dSYM path, the build id of each Android library and
  its unstripped path, and the bytecode source map (or why there is none). Paths are relative to the output
  directory, and to the version directory once published.
- **`nativeModules`.** The Nitro modules every engine carries, plus the project's own.
- **`contract`.** The contract model below, as read: surfaces sorted by name, props in declaration order, and the
  project's contracts in `channels` (empty without contracts). The contract hash is SHA-256 over its canonical JSON
  (schema, every surface name and props schema, channels), so a renamed or removed surface, a new prop, a changed
  type, optionality or order, and any change of a contract all change it; the order of the `registerSurface` calls
  and source locations do not. A project without contracts keeps the hash it had.
- **`toolchain.contractGenerator`.** Only for a project with contracts: the version of the contract library and the
  versions of its generator's canonical form and emitter, as `<version> (canonical form 1, emitter 7)`.

## Tests

```sh
cd packages/nitro-ui-brownfield-cli && bun test
```
