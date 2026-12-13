# `nuib publish`

`nuib publish` takes what `nuib package` wrote (`<project>/.nuib/out`) and publishes it as one version in a **local
registry directory**. Nothing leaves the machine: there is no network, no credentials and no remote. A CI job can
later copy or serve the directory; serving it is not part of `nuib`.

```sh
cd examples/surfaces
nuib package                 # strip, symbols, source maps, manifest
nuib publish                 # to brownfield.registry, or --registry <dir>
nuib check                   # from now on, compares with the last published manifest
```

| Option | Default | |
| --- | --- | --- |
| `--registry <dir>` | `brownfield.registry`, relative to the project | the registry directory |
| `--force` | off | replace a version that is already published |
| `--out <dir>` | `<project>/.nuib/out` | what `nuib package` wrote |
| `--project <dir>` | current directory | the React project |

Exit code 0 when published, 1 when refused or failed; the reason is printed.

## What it refuses, before writing anything

1. **A version that is already published**, unless `--force`. A forced republish is compared with the version before
   it, and replaces the old files only once the new ones are complete.
2. **A packaged output that is not the current sources'**: another name or version than `brownfield`, or another
   contract hash than the sources have now. Run `nuib package` again.
3. **The dev variant.** Only the release variant is published (the dev variant is for development builds and is never shipped). This is read
   from the manifest and from each binary: `NitroUIBrownfieldVariant` in every XCFramework slice's `Info.plist` and the AAR's
   `assets/nitro-ui-brownfield/variant` must say `release`.
4. **Files that are not the manifest's.** The manifest (schema `nuib.manifest/6`) records the SHA-256 of every file of
   the packaged artifacts; a file changed, added or removed since `nuib package`, a slice the manifest does not list,
   or a manifest without hashes is refused, with every problem listed. `nuib package` itself never
   leaves a manifest beside binaries it did not finish: it removes the old manifest first and writes the new one last.
   The packaged manifest and the last published one must be in format `nuib.manifest/6`; a manifest in another format
   is refused: package again with `nuib package`.
5. **A version the check policy rejects.** `nuib publish` runs `nuib check` against the last published version and refuses when it fails: a contract break without a major bump (0.x: without a minor
   bump), a configured version lower than the previous one, a contract that cannot be read, a type error. The check
   report is printed either way.

"The last published version" is the highest published version that is lower than the one being published. Versions
above it belong to another line: a 1.4.1 maintenance release is compared with 1.4.0, not with a published 2.0.0.

## Registry layout

```
<registry>/
  .gitignore                                         "*": the registry never reaches git
  registry.json                                      index, schema nuib.registry/1
  maven/<group path>/<artifact>/maven-metadata.xml   versions, latest, release
  maven/<group path>/<artifact>/<version>/           <artifact>-<version>.aar, .pom (and Gradle's .module)
  <name>/<version>/
    manifest.json                                    the packaged manifest (schema nuib.manifest/6)
    size-report.json                                 schema nuib.size-report/1
    size-report.txt                                  the same, for people
    swiftpm/Package.swift                            binaryTarget(name: "<name>", path: "<name>.xcframework.zip")
    swiftpm/<name>.xcframework.zip                   the XCFramework under its own name, links kept as links
    swiftpm/checksum.txt                             the SwiftPM checksum of the zip (SHA-256)
    symbols/ios/<slice>/<name>.framework.dSYM        one dSYM per iOS slice
    symbols/android/<abi>/<library>.so               the unstripped libraries of each ABI
    symbols/<platform>/main.hbc.map                  source map of the app bytecode
    symbols/<platform>/main.js                       the bundled app JS the map points into
```

`registry.json` lists, per artifact name, each published version with its platforms, its contract hash and the time
of publication. The manifest's `symbols` paths are relative to the version directory.

One registry holds one line of versions per artifact name. A version is published once, with the platforms of the
project that packaged it. Two projects that name their artifact alike but have different contracts need one registry
each. The example project of this repository (`examples/surfaces`) sets no `registry`: pass `--registry <dir>`.

## Consuming a published version

**iOS (SwiftPM).** Add `<registry>/<name>/<version>/swiftpm` as a local package (Xcode: Add Package Dependencies →
Add Local, or `.package(path:)`), link the product `<name>`, `import <name>`. The package's binary target points at the
zip next to it; SwiftPM unpacks it. Served from a URL later, the target becomes
`.binaryTarget(name: "<name>", url: "<base URL>/<name>.xcframework.zip", checksum: "<checksum.txt>")`; the comment
at the top of the published `Package.swift` has that line with the checksum filled in.

**Android (Maven).** Add the registry's Maven directory as a repository and depend on the coordinate:

```kotlin
// settings.gradle.kts
dependencyResolutionManagement { repositories { google(); mavenCentral(); maven { url = uri("<registry>/maven") } } }
// app/build.gradle.kts
android { defaultConfig { ndk { abiFilters += "arm64-v8a" } } }
dependencies { implementation("<group>:<artifact>:<version>") }
```

The `abiFilters` line is needed: the AAR's own native libraries are arm64-v8a only (`nuib package --android-abis`),
while Cronet, from the POM, brings other ABIs; a device whose primary ABI is one of those would install the app and
crash with `UnsatisfiedLinkError` at the first `configure`.

`nuib link` still points an app at `<project>/.nuib/out`, not at the registry: linking is the fast local loop, a
published version is what the app pins.

## Size report

Every publication carries `size-report.txt` and `size-report.json`: the weight per layer and per slice/ABI, as packaged
(stripped), and the difference from the previous published version, so a jump in size shows in the pull request, not in
the store. They come from the manifest; nothing is rebuilt.

| Layer | iOS slice | Android ABI |
| --- | --- | --- |
| engine | stripped binary − framework − facade | libNitroUIRuntime.so − framework + the other `.so` |
| framework | code and data of `NitroUIFramework.o` | code and data of `NitroUIFramework.c.o` |
| facade | code and data of the facade's objects + `.swiftinterface` | the generated classes in `classes.jar` (all ABIs) |
| content | `main.hbc` | `assets/main.js` (all ABIs) |

Framework and facade are measured before linking (dead stripping can make their linked share slightly smaller); the
total is exact. Against a manifest of schema 3 or older, only totals are compared.

## Symbolicate

The binaries in a published version are stripped. Its `symbols/` directory reads a crash; the manifest's `symbols`
ties each file to its binary.

### iOS native frames (dSYM)

Check that the dSYM belongs to the binary in the crash (the report's "Binary Images" UUID), then resolve each address
with the load address the report gives for the framework:

```sh
dwarfdump --uuid <version>/symbols/ios/ios-arm64/HostUI.framework.dSYM      # = platforms.ios.symbols.slices["ios-arm64"].uuid
atos -arch arm64 -o <version>/symbols/ios/ios-arm64/HostUI.framework.dSYM -l <load address> <address> …
```

Xcode and crash reporters find the dSYM by UUID when it is added to their symbol store (or Spotlight-indexed).

### Android native frames (unstripped `.so`)

```sh
llvm-readelf -n <version>/symbols/android/arm64-v8a/libNitroUIRuntime.so | grep "Build ID"   # = the tombstone's BuildId
ndk-stack -sym <version>/symbols/android/arm64-v8a -i tombstone.txt
llvm-addr2line -f -C -i -e <version>/symbols/android/arm64-v8a/libNitroUIRuntime.so <pc>
```

`llvm-readelf`, `llvm-addr2line` and `ndk-stack` are in the NDK (`$ANDROID_HOME/ndk/<version>/…`).

A library in the AAR can have no unstripped copy here: a prebuilt one whose debug info names only another machine's
paths (fbjni today) is not published under `symbols/`; the manifest lists only the libraries that were copied.

### Build-machine paths

`nuib package` ends each platform with a leak check over the artifact and its `symbols/` (home and temporary
directories, the project's path, the substrings in `ARTIFACT_LEAK_FORBID`): the release variant fails on a finding,
so nothing that names this machine reaches a version you publish. Before publishing, run the same check over the whole
output with the names the CLI does not guess (repository folder, user name), as the registry rig's `leaks` command
documents.

### JS frames (source map)

The React framework is compiled to C: its frames are native and are read with the dSYM or the `.so` above. The app's
own code is Hermes bytecode compiled without debug info (`-g0`), so a JS stack trace shows bytecode offsets, for
example `at Crasher (address at main.hbc:1:4711)`. `main.hbc.map` maps such an offset (line 1, column = offset) to a
source position. `nuib package` keeps the bundler's own map when it can prove that it describes the packaged bytecode:
its `sources` are then the original files, relative to the project (`../src/surfaces/Crasher.tsx`), with their text in
`sourcesContent`, and the offset resolves to the line and column in that file. When it cannot, it writes a map of
`main.js`, the bundled JS beside it: `sources` is `["main.js"]`, the offset resolves to a line and column of the
bundle, and the `//#region <file>` line above that line names the source file. `main.js` is written in both cases.
`src/publish/sourcemap.ts` has `originalPosition` for the lookup in either map and `originalFile` for the region
lookup in `main.js`.
