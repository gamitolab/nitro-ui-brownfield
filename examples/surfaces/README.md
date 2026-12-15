# surfaces

The React project both example apps consume: [`../ios`](../ios) (UIKit) and [`../android`](../android) (Views). It
declares three surfaces in `src/surfaces.tsx`, and each surface's props type is its contract with native code:

| Surface | Props | Shown by the apps as |
| --- | --- | --- |
| `Profile` | `userName: string` | a full screen on the app's own navigation stack |
| `Counter` | `count: number` | a block embedded in a native screen, whose props a native control changes |
| `Note` | `title: string` | a block with a text field, which the iOS app covers with the keyboard, resizes and re-attaches; it also holds a tap count and the number of mounted blocks, state that lives in React only, which the Android app checks after a re-creation |

`nuib package` turns this project into one binary per platform, with native factories generated from those props
types. The `brownfield` key in `package.json` configures it:

- `name: "HostUI"`: the Swift package, framework and module on iOS, and the Kotlin facade `HostUI` on Android.
- `android.group` and `android.artifact`: the Maven coordinate `com.gamitolab:nitro-ui-brownfield-example`; the
  Kotlin package is `<group>.<name in lower case>`, `com.gamitolab.hostui`.
- `hosts`: the two example apps, for `nuib dev ios` and `nuib dev android`.

`app.json` names the two apps' native projects so that `nitro-ui prepare` prepares both platforms for packaging; this
project has no native project of its own.

Every `nitro-ui-*` package in `package.json` is pinned to exactly 0.6.1, the Nitro UI version the library in this repository supports, and `nitro-ui-brownfield` and `nitro-ui-brownfield-cli` are at 0.1.1, which in this repository resolves to the workspace packages.

The `*.presets.json` files next to each surface are sample props for the viewer app (`nuib dev ios --viewer`).

## Commands

Run from this directory, after the setup in the example apps' READMEs (install, CLI build, `nuib patches install`):

```sh
bun run nitro:prepare                    # nitro-ui prepare --clean
bun run package --platform ios           # writes .nuib/out/ios/HostUI (also --platform android, or both by default)
bun run dev ios                          # nuib dev ios: the iOS example live on the booted simulator
bun run dev android                      # the same on the running Android emulator
bun run typecheck
```

Outputs and caches go to `.nuib/`, which `nuib package` keeps out of git. Packaging options and the dev loop are in the
CLI's README.
