# Unit tests of the development units (iOS)

`DevelopmentServerSourceTests.swift` and `DevelopmentProbeTests.swift` test `ios/DevelopmentSource.swift` (where a
development build finds its dev server: launch argument, then pairing file, then the URL recorded in the framework's
`Info.plist`; `off` means no server; an empty value falls through) and `ios/DevelopmentProbe.swift` (the 2 s probe).

`MemoryWarningTests.swift` tests the facade (`facade/BrownfieldRuntime.swift`) with a counting engine: a memory
warning notification asks a booted runtime to collect, and collects nothing before the first boot or after a failed
one.

`AppearanceForwardingTests.swift` tests `facade/AppearanceForwarding.swift`: the hosts tell Nitro UI of a light or dark
switch once per window and change, under the name Nitro UI observes.

They run on the iOS simulator. The library's dependencies resolve only from a staged copy, so run them from the one
`nitro-ui prepare` writes for a React project that depends on this library, such as `examples/surfaces` (run
`bun install` first if `.nitro` is missing or stale):

```sh
cd examples/surfaces/.nitro/native/app-nitrobrownfieldcore
xcodebuild test -scheme NitroBrownfieldCore -destination "platform=iOS Simulator,name=<simulator>" \
  -derivedDataPath <scratch>/dd CODE_SIGNING_ALLOWED=NO
```

Every file here is wrapped in `#if NUIB_UNIT_TESTS && DEBUG`, which only the test target defines. `nuib package`
excludes `ios/Tests` from the core (`scripts/ios/binary-package.swift`); the guard stays, so a manifest that compiles
all of `ios/` still gets nothing from these files.
