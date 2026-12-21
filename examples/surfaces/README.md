# surfaces

The React project both example apps consume: [`../ios`](../ios) (UIKit) and [`../android`](../android) (Views). It
declares three surfaces in `src/surfaces.tsx`, and each surface's props type is its contract with native code:

| Surface | Props | Shown by the apps as |
| --- | --- | --- |
| `Profile` | `userName: string` | a full screen on the app's own navigation stack |
| `Counter` | `count: number` | a block embedded in a native screen, whose props a native control changes |
| `Note` | `title: string` | a block with a text field, which the iOS app covers with the keyboard, resizes and re-attaches; it also holds a tap count and the number of mounted blocks, state that lives in React only, which the Android app checks after a re-creation |

It also declares one contract file, `src/app.contract.ts`, with two contracts the apps use in both directions:

| Contract | Provided by | Members | Used by |
| --- | --- | --- | --- |
| `AppServices` | the native app | `greeting(name)` (sync), `checkIn()` (Promise), `messages` (`Value<number>`) | `Profile` shows the greeting and has a "Check in" button; `Counter` shows `Messages: <n>` |
| `CounterReport` | the `Counter` block (`useProvide`) | `describe()` (sync), `describeLater()` (Promise) | the native screen around the block, with its "Ask the block" button |

`package.json` declares `nitro-ui-brownfield-contract`, so `nuib package` generates the contracts and compiles them
into both binaries: the iOS app finds `Contracts` and the generated types in `HostUI`, the Android app in package
`nitroui.brownfield.contract`. The TypeScript half goes to `src/contracts/generated/`, which git ignores, so run
`nuib package` before `bun run typecheck`. In this repository the library is the workspace package, so `nuib package`
writes the native half into `packages/nitro-ui-brownfield-contract/generated/` and replaces the placeholder spec there
(`git checkout packages/nitro-ui-brownfield-contract/generated` puts it back).

`nuib package` turns this project into one binary per platform, with native factories generated from those props
types. The `brownfield` key in `package.json` configures it:

- `name: "HostUI"`: the Swift package, framework and module on iOS, and the Kotlin facade `HostUI` on Android.
- `android.group` and `android.artifact`: the Maven coordinate `com.gamitolab:nitro-ui-brownfield-example`; the
  Kotlin package is `<group>.<name in lower case>`, `com.gamitolab.hostui`.
- `hosts`: the two example apps, for `nuib dev ios` and `nuib dev android`.

`app.json` names the two apps' native projects so that `nitro-ui prepare` prepares both platforms for packaging; this
project has no native project of its own.

Every `nitro-ui-*` package in `package.json` is pinned to exactly 0.6.1, the Nitro UI version the library in this repository supports, and `nitro-ui-brownfield` and `nitro-ui-brownfield-cli` are pinned to the version of the packages in this repository, so they resolve to the workspace packages.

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
