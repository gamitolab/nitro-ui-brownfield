# Advanced: link, unlink and the pairing file

`nuib dev ios` and `nuib dev android` cover the normal development loop (see the [README](../README.md)). They link the
host app to the dev artifact, build it, install it, start the dev server and point the host back at its published
dependency when they end. This page covers what they do not:

- another port or another machine for the dev server;
- a physical device;
- a native developer who wants an unpublished **release** build of the React project in their app;
- a native app that is not the configured host.

The tools are the two commands the simple flow uses inside (`nuib link`, `nuib unlink`) and the pairing file the
library reads.

## `nuib link` and `nuib unlink`

```sh
cd <react project>
nuib link ../native-app              # publish the release variant locally and point the app at it
nuib link --dev ../native-app        # the same with the dev variant
nuib unlink ../native-app            # undo
```

`nuib link` runs `nuib package` (the variant's default output), then, for iOS, adds the local SwiftPM wrapper package
to the Xcode project's own workspace: one `FileRef` in `<App>.xcodeproj/project.xcworkspace/contents.xcworkspacedata`
(the file is created if missing). A package in the workspace overrides the project's package dependency with the same
identity (the artifact's name): Xcode's local package override. The project file is not changed.

- Command line: `xcodebuild -workspace <App>.xcodeproj/project.xcworkspace -scheme <scheme> …` (checked).
  `xcodebuild -project` ignores the override (checked).
- Xcode: opening the project should pick up the override (Xcode's documented local package override); not checked
  here, only `xcodebuild` was.
- The app must already depend on a package named like the artifact; otherwise `link` refuses. Checked with a
  local-path dependency (the iOS example app, `examples/ios`); a remote (published) dependency is not checked yet.

`nuib unlink` removes exactly that `FileRef` (and the file, if `link` created it and nothing else was added). Links
are recorded in `<project>/.nuib/links.json`.

Without `--platform`, `nuib link` links the one platform the `brownfield` key configures (iOS when it configures
both). With `--platform android` (or an Android-only key), `nuib link` runs `nuib package --platform android`
(arm64-v8a) and writes one Gradle init script, `<Gradle user home>/init.d/nuib-link-<hash of the app's build
directory>.gradle` (`$GRADLE_USER_HOME`, else `~/.gradle`). Gradle runs the scripts in that directory for every
build; this one returns at once unless the build's root directory is the app's. For that build it adds the local
repository (`<out>/android/maven`) as an `exclusiveContent` repository for the artifact's module only, in
`dependencyResolutionManagement` (and in every project when the build allows project repositories). So the same
coordinates resolve from the local AAR and from no other repository, and the build prints `nuib link: <group>:<artifact>
resolves from <repository> (<variant>)`. The app's build files are not changed. `nuib unlink` deletes that one file.

- Checked: `./gradlew :app:installDebug` of the Android example app (`examples/android`) resolved the dev AAR after `nuib link --dev` (its APK
  carries the `dev` variant asset) and the release AAR again after `nuib unlink`.
- Android Studio runs the same Gradle build, so a sync should pick it up; not checked here.
- The app must already declare `<group>:<artifact>` in a build file (or a version catalog); otherwise `link` refuses.

### A link blocks a release build

A link applies to every build of the app on this machine, Release, archives and `bundleRelease` included: with a
dev link in place, a store build would ship the dev variant. So while `<project>/.nuib/links.json` records a link:

- `nuib package --variant release` and `nuib publish` refuse and exit 1, naming the linked app and the `nuib unlink`
  command that clears it;
- `nuib link` on iOS warns when the workspace file it edits is tracked by git (Xcode projects usually commit it, and
  the override is an absolute path on this machine): do not commit it while linked.

`nuib dev ios|android` records its own link with its process id and removes it when it ends. If that process was
killed (so it could not clean up), the next `nuib dev` sees that the process is gone, unlinks the host and says so. A
link made with `nuib link` is never removed by `nuib dev`.

## The pairing file

The dev variant loads from the dev server URL it recorded when it was packaged (`http://localhost:<dev.port>`;
iOS: `NitroUIBrownfieldDevServerURL` in the framework's `Info.plist`, Android: the asset `nitro-ui-brownfield/dev-server`). The
pairing file overrides that URL for one installed app, for example for a server on another port or machine. Order of
precedence: the iOS launch argument `-NitroBrownfieldDevServer <url>`, then the pairing file, then the recorded URL.
A pairing of `off` means "no server": the app starts from its embedded content.

The file holds one line, the URL. Write it by hand:

```sh
# iOS simulator: in the app's data container
container="$(xcrun simctl get_app_container <udid> <bundle id> data)"
mkdir -p "$container/Library/Application Support/nitro-ui-brownfield"
echo http://192.168.1.20:8090 > "$container/Library/Application Support/nitro-ui-brownfield/dev-server"
xcrun simctl terminate <udid> <bundle id>; xcrun simctl launch <udid> <bundle id>

# Android (a debuggable app): files/dev-server in the app's data
adb shell run-as <application id> sh -c "'mkdir -p files && echo http://192.168.1.20:8090 > files/dev-server'"
adb shell am force-stop <application id>   # then start the app again

# Remove it: delete the same file (iOS) or `adb shell run-as <application id> rm -f files/dev-server`.
```

A server on this computer is reached on an Android emulator through `adb reverse tcp:<port> tcp:<port>`
(`nuib dev android` runs it). A physical iOS device is not supported by the pairing either.

## A native developer: an unpublished change in the real app

1. In the React project, link your app: `nuib link ../native-app` for the release variant, `nuib link --dev
   ../native-app` for the dev variant (development loading).
2. Build and run your app (iOS: through its project workspace; Android: `./gradlew :app:installDebug` or Android
   Studio). The dev variant tries the recorded dev server at launch: start it with `nuib dev` in the React project.
   Save a file: Fast Refresh keeps the state; `r` in the server's terminal reloads.
3. Done: `nuib unlink ../native-app`.

Your app's code does not change for any of this: it calls `<Name>.start()` or `BrownfieldRuntime.shared.configure`
(Android: `BrownfieldRuntime.configure`) as before.
