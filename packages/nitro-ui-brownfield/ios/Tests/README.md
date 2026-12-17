# Unit tests of the library (iOS)

`DevelopmentServerSourceTests.swift` and `DevelopmentProbeTests.swift` test `ios/DevelopmentSource.swift` (where a
development build finds its dev server: launch argument, then pairing file, then the URL recorded in the framework's
`Info.plist`; `off` means no server; an empty value falls through) and `ios/DevelopmentProbe.swift` (the 2 s probe).

`MemoryWarningTests.swift` tests the facade (`facade/BrownfieldRuntime.swift`) with a counting engine: a memory
warning notification asks a booted runtime to collect, and collects nothing before the first boot or after a failed
one.

`AppearanceForwardingTests.swift` tests `facade/AppearanceForwarding.swift`: the hosts tell Nitro UI of a light or dark
switch once per window and change, under the name Nitro UI observes.

The facade's surface activity and runtime lifecycle, with a fake engine (`FakeEngine.swift`) given to
`BrownfieldRuntime(engine:notificationCenter:)`:

- `SurfaceActivityTrackerTests.swift`: the activity rule without UIKit (`facade/SurfaceActivityTracker.swift`).
- `RuntimeLifecycleTests.swift`: `BrownfieldRuntimeListener`, `generation` and the order of a runtime's destruction.
  One test puts a block in a window.
- `SurfaceActivityHostTests.swift`: the hosts' appearance in a key window, the registry edges, the listeners and what
  is sent to JavaScript. In this test bundle, with no host app, root changes, pushes, pops and window moves reach the
  appearance callbacks; a modal presentation never reaches the window, so no case here presents.
- `RestartInsideJavaScriptTests.swift`: `restart()` and a replacing `configure` called while the engine reports
  JavaScript on the stack wait for the next main run-loop turn; outside JavaScript they still run before they return.
- `ActivityRecorder.swift`: the listener these files record with.

`JavaScriptEntryProbeTests.swift` tests the core's answer to "is JavaScript on the stack?" (`ios/EngineImpl.swift`,
`ios/JavaScriptEntryProbe.swift`) with a real runtime and nothing running: the answer is "no", so `restart()` outside
JavaScript is not deferred. The "yes" answer needs JavaScript that calls native code, which this bundle does not have.
`LoadedContentTests.swift` tests what a boot reports as its content (`BootReport.loadedContent`,
`BrownfieldRuntime.loadedContent`) for the three cases, with an engine that boots nothing.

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
