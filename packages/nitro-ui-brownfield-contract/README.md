# nitro-ui-brownfield-contract

Typed two-way contracts between a native host app and React rendered by Nitro UI Brownfield.

**Preview, and independent.** This is a preview release, version 0.2.0. It is an independent, third-party library built on the Nitro UI framework by Margelo. It is not made, sponsored, reviewed or endorsed by Margelo or the Nitro UI team. "Nitro UI" and "Margelo" are used only to say what this library works with.

This package holds the contract vocabulary, the generator (the reader, the validator, the canonical form, the hash, the emitters and the `nitro-ui-contract` command), the React side of the runtime and the native runtimes for iOS (Swift) and Android (Kotlin), all bound to the base `nitro-ui-brownfield`.

> **State of this version.** The package holds both halves: the generator and the React runtime, and the native
> runtimes in Swift and Kotlin with the Nitro module that joins them to an app ([The native half](#the-native-half)).
> How it reaches a host is stated once, in that section. Both native halves bind to the base's surface activity and
> runtime lifecycle API (`BrownfieldRuntime.activity`, `generation` and the `BrownfieldRuntimeListener` callbacks for
> them). The example apps are `examples/contract-ios` and `examples/contract-android`. The website documents the library under
> [Communication](https://nuib.gamitolab.com/communication/overview/).

It is an independent library for Nitro UI. The paths below (`src/…`, `test/…`) are paths of this package in its repository; the published package holds the built code (`dist/`).

## Writing a contract

```ts
// shop.contract.ts
import type { Contract, Value } from 'nitro-ui-brownfield-contract'

export type Session = { userId: string; signedIn: boolean }

export interface Shop extends Contract {
  translate(key: string): string        // sync call
  getAccessToken(): Promise<string>     // async call
  trackEvent(name: string): void        // call without an answer
  session: Value<Session>               // value that can change
}
```

The return type decides the kind of a member. A property must be `Value<T>`.

Supported types: `string`, `number` (a double), `boolean`, `Int64`, `UInt64`, `ArrayBuffer`, `T[]`, `Record<string, T>`, `T | undefined` and `name?: T` (in a parameter, a result, a struct field or a value), and named types: structs (`type` or `interface`), unions of at least two string literals, numeric `enum`s, and named unions of distinct primitive types.

Everything else is refused with a diagnostic that names the file, line, contract, member and what to write instead. Examples: `null`, bare `bigint`, `Error`, `Date`, `Map`, `Set`, tuples, inline unions, unions of structs, anonymous object types, callbacks, generics other than `Value<T>`, recursive structs, names that are keywords in C++, Swift, Kotlin or TypeScript. The full list is `DIAGNOSTICS` in `src/generator/diagnostics.ts`; the keyword lists are in `src/generator/keywords.ts`.

## Contract rules

The numbered rules that refuse a contract. A number is stable once published. A diagnostic that applies one prints its number and this text. The list is `CONTRACT_RULES` in `src/generator/rules.ts` (exported from `nitro-ui-brownfield-contract/generator`), and `test/generator/rules.test.ts` fails when the two differ.

- Rule 1: A type name has one shape, differs from every other type name by more than case, and is not the name of a contract or of a vocabulary type; no contract, call or type is generic except the vocabulary's `Value<T>`
- Rule 2: A value `x` generates the names `getX` and `addOnXChangedListener`; no member of the contract may have one of them, and no two values may generate the same ones
- Rule 3: `null` is not a type of the contract language, alone or in a union
- Rule 4: No bare `bigint`, and no number literal type or union of number literals
- Rule 5: `Error` and the other built-in error classes are not value types
- Rule 6: A named union may not have a struct among its cases
- Rule 7: A union is a named type; the only union written inline is `T | undefined`
- Rule 8: No tuple types
- Rule 9: A member, a parameter or a struct field may not take a name that is reserved in C++, Swift, Kotlin, TypeScript or Nitro
- Rule 10: No function type, constructor type or `Function` as a type
- Rule 11: Contract names differ by more than case; no contract or type may take a name the generated code declares, a prefix nitrogen uses for its own types, or `J` followed by another declared name; no member may generate a struct name that another member or a contract also generates

The other diagnostics have no numbered rule: a shape nitrogen rejects, or one the contract language does not have.

## API

Contract files import only the vocabulary types (`Contract`, `Value`, `Int64`, `UInt64`) from the root entry, `nitro-ui-brownfield-contract`; type imports pull in no runtime code. The root also holds the React side (next section). The generator front half is the `nitro-ui-brownfield-contract/generator` entry.

```ts
import { readContracts, hashContract, formatDiagnostic } from 'nitro-ui-brownfield-contract/generator'

const { model, diagnostics } = readContracts(['src/shop.contract.ts'])
if (diagnostics.length > 0) throw new Error(diagnostics.map(formatDiagnostic).join('\n'))
for (const contract of model.contracts) console.log(contract.name, hashContract(contract))
```

- `readContracts(files)` takes paths or `{ path, text }` objects. Every interface in those files that extends `Contract` is a contract. Types are read when a contract reaches them, from those files or from files they import. `model` is plain JSON-safe data and holds only the contracts that read cleanly. Emit nothing unless `diagnostics` is empty.
- `hashContract(contract)` returns the contract hash. `canonicalForm(contract)` returns the text it hashes.

## Using it from React

```tsx
import { useContract, useValue, useProvide, provide, providedValue } from 'nitro-ui-brownfield-contract'
import { Shop } from './shop.contract.generated'
import { Orders } from './orders.contract.generated'
import { BackHandler } from './back-handler.contract.generated'
import { Loyalty } from './loyalty.contract.generated'

function Cart({ hasUnsavedChanges }: { hasUnsavedChanges: boolean }) {
  const shop = useContract(Shop)                  // whoever provides Shop now
  const session = useValue(shop.session)          // undefined until someone provides it
  useProvide(Orders, { showOrder(id) { openOrder(id); return true } })
  useProvide(BackHandler, { handleBack: () => discardDraft() }, { enabled: hasUnsavedChanges })
  return <Text>{shop.translate('cart.title')} {session?.userId}</Text>
}

const points = providedValue(0)
provide(Loyalty, { points, redeem: async (code) => redeemCode(code) })
points.set(120)
```

- `useContract(C)` and `consume(C)` return one reference per contract. Each call goes to whoever provides `C` at that moment. A sync or `void` call throws `ContractError` when nobody provides it. A `Promise` call rejects with it instead.
- `useValue(ref)` re-renders when the value changes. While the screen that renders the component is covered, it does not re-render; when that screen is shown again, it renders once with the latest value.
- `useProvide(C, implementation, { enabled })` provides `C` while the component is mounted. Native always calls the latest `implementation`. State changes made inside a synchronous call from native are on screen when the call returns, and app code never flushes.
- `provide(C, implementation)` provides `C` outside components and returns a handle with `withdraw()` and `setEnabled(enabled)`. A later `provide` of the same contract replaces it. A value there is a constant or a `providedValue(initial)`, whose `set` reaches native at once.
- `ContractError` has `reason` (`'no-provider'`, `'not-provided-here'`, `'contract-mismatch'`, `'runtime-gone'`, `'wrong-thread'`, `'provider-failed'` or `'unknown-contract'`), `contract`, `member`, `bundleHash` and `binaryHash` (for a mismatch), and `raw`.

A host's `void` call to a React provider runs like a sync call: on the main thread, the React provider runs before
the call returns, in order with the host's other calls, and a failure inside it throws `ContractError`
(`provider-failed`) at the call. From another thread, the call returns at once and the provider runs on a later
main-thread turn, in the order the calls were made; a failure there is dropped, because nobody waits for it.

Only component providers (`useProvide`) are flushed in the same call. A module-level `provide` belongs to no screen,
so its functions run unwrapped: state it changes through a store is on screen in a later frame, not when the native
call returns. This is by design; a React state change that native must see in the same call belongs in a
component provider.

Calling `BrownfieldRuntime.restart()` or `configure(bundle:bootPolicy:)` from host code that JavaScript is running is safe: a host provider that React calls, or a listener of a value React provides. The base never destroys the runtime under that JavaScript call: the restart is applied on the next main-thread turn, after the call returns. Outside JavaScript, both still run before they return.

The runtime reaches the base and native only through `src/runtime/ports.ts`. Importing the package binds them to the base's internal API (`nitro-ui-brownfield/internal`): the package entry loads `src/runtime/base.ts` first, so app code never meets an unbound runtime. Imported without the entry (the unit tests), every call fails with `ContractError` (`runtime-gone`, "not bound").

## Canonical form

Each contract has one exact hash. The hash is the SHA-256 of the canonical form, UTF-8 encoded, written as 64 lower-case hexadecimal characters with no truncation.

The canonical form is built from the model, never from the source text. It has these lines, joined by `\n`:

1. `nitro-ui-brownfield-contract canonical form <version>`
2. `contract <ContractName>`
3. One line per member, in declaration order:
   - a call: `name(p1:T1,p2?:T2):R`. Parameter names are kept, and `?` marks a parameter written `p?: T`. `R` is the type, `void`, or `Promise<T>` (`Promise<void>` for a Promise with no value).
   - a value: `name:Value<T>`

Types are written as follows:

| Model | Written |
| --- | --- |
| primitives | `string`, `number`, `boolean`, `Int64`, `UInt64`, `ArrayBuffer` |
| optional | `T\|undefined` |
| array, record | `T[]`, `Record<string,T>` |
| struct | `Name=struct{f1:T1,f2?:T2\|undefined}`, with fields in declaration order |
| string union | `Name=enum("a"\|"b")`, with values in declaration order, JSON-quoted |
| numeric enum | `Name=enum{A=0,B=5}`, with members in declaration order |
| union of primitives | `Name=union(string\|number)`, with cases in declaration order |

Each named type is written out in full wherever it is used, so a change to a struct changes the hash of every contract that reaches it.

These edits change the hash:

- a parameter, result or value type
- sync call to Promise call
- an added, removed or renamed member
- members reordered
- a renamed parameter
- a parameter made optional, and `p?: T` against `p: T | undefined`
- a struct field added, renamed, retyped, reordered or made optional
- a struct or enum renamed
- an enum value added or reordered
- the contract renamed

These edits do not change the hash:

- comments, whitespace, line breaks and line endings
- separators (`;` or `,`) and parentheses
- quote style
- `readonly`
- `interface` against `type` for a struct
- where in the file, or in which file, a type is declared
- unused types
- the path of the contract file

All of this is pinned by `test/generator/hash.test.ts`.

**Why this form.** Member order, parameter names, field order and case order are all part of the generated Swift and Kotlin API: argument labels, memberwise initialisers, and positional variant cases. Two contracts that differ in any of them give a different binary API, so the hash tells them apart. Formatting does not reach the model, so it cannot reach the hash.

`CANONICAL_FORM` in `src/generator/canonical.ts` is the one constant to change. It holds `version`, `memberOrder` (`'declaration'` or `'name'`) and `parameterNames`.

## Generating

```sh
nitro-ui-contract generate 'src/**/*.contract.ts' \
  --js src/generated --specs contracts-module/src --swift ios/Contracts --kotlin android/contracts
```

`nuib package` runs this command itself, with the paths of the installed package, before it builds a binary; run it
by hand for a host that builds the library from source.

The command reads the contracts, checks them and writes the generated code. When any contract has a diagnostic, it prints every diagnostic on one line, exits 1 and writes nothing. A diagnostic of a numbered rule is `file:line:column: CODE (rule N): <rule text>. contract "C", member "m": message`, with the text of [Contract rules](#contract-rules); any other is `file:line:column: CODE contract "C", member "m": message`. For example:

```
contracts/bad.contract.ts:2:46: NULL_TYPE (rule 3): `null` is not a type of the contract language, alone or in a union. contract "Bad", member "a": null is not allowed in a contract; write `T | undefined` or `name?: T`
```

 Patterns are expanded by the command; input order does not matter. An input is a contract file or a pattern: a directory is refused with a message that names it. The command runs on Node 24 or later.

| Option | What goes there |
| --- | --- |
| `--js <dir>` | The TypeScript half: `<file>.generated.ts` per contract file, with one token per contract (name, hash, member kinds, the `consume` and `provide` statics) and the contract's types re-exported. |
| `--specs <dir>` | The Nitro specs: `<Contract>.nitro.ts` per contract (its structs and enums, the class JS consumes, the struct of functions JS provides) and `Contracts.nitro.ts` (one `consume<C>` and one `provide<C>` static per contract, the `Registration` handle, `ValueSubscription`). This is the `src` folder of a Nitro module whose `nitro.json` is `nitroConfig()` from `nitro-ui-brownfield-contract/generator`. |
| `--swift <dir>` | `facade/<Contract>.swift`: what the app imports, pure Swift (token, value types, `<Contract>Provider` protocol with `async throws` for Promise members, `<Contract>Consumer`). `core/Hybrid<Contract>.swift` and `core/HybridContracts.swift`: adapters to nitrogen's code. |
| `--kotlin <dir>` | `facade/nitroui/brownfield/contract/<Contract>.kt`: what the app imports, pure Kotlin (`suspend fun` for Promise members). `core/<nitrogen package>/Hybrid<Contract>.kt` and `HybridContracts.kt`: adapters. |
| `--manifest <file>` | Every written file with its SHA-256, and every contract with its hash. Default `<specs>/nitro-ui-contract.manifest.json`. |
| `--check` | Write nothing; exit 1 and name each file that is missing, stale or left over. Use it in CI. |
| `--help`, `-h` | Print the usage. |

A second run with the same inputs writes nothing and says so. When a contract is removed, the files the previous manifest lists for it are removed; files the manifest does not list are never removed.

Every file is written to a temporary file next to it and then renamed over the old one, never written in place. A file of an installed package can be a hard link (Bun's default install backend on Linux and Windows) or a symbolic link (`bun install --backend symlink`) into Bun's global cache; the rename replaces the link, so the cache and the other projects installed from it keep the shipped placeholder.

One install of the package holds the generated code of one app: the command and `nitro-ui prepare` write into the package's own folder. In a workspace with several apps that use contracts, give each app its own copy of the package (see [Where an app's generated native half lives](#where-an-apps-generated-native-half-lives)); two apps that share one install overwrite each other's generated code.

The manifest also protects a generated file that was edited by hand. Before the command overwrites or removes a file the previous manifest lists, it compares the file's content with the SHA-256 recorded there. When they differ, the file was changed since it was generated: the command names each such file, writes nothing, removes nothing and exits 1. Delete the file or move it away, then run the command again. For example:

```
nitro-ui-contract: ios/Contracts/facade/Shop.swift was changed since it was generated, and this run would overwrite it; delete it or move it away, then run again
nitro-ui-contract: 1 file would be lost; nothing written, nothing removed
```

A file at an output path that the previous manifest does not list is not compared and is written over: that is how the first run replaces the placeholder spec this package ships, and what happens to every output file when the manifest was deleted. `--check` never writes or removes anything; it reports an edited file as stale or left over.

The generated code calls the library's fixed runtime and declares none of it; the symbols it needs per language are `FIXED_RUNTIME` in `src/generator/emit/names.ts`. Every name the emitters write is in that file, one table per language.

Limits of nitrogen (observed with 1.0.0-alpha.nightly.137):

- nitrogen names one Swift file after the whole type of each function JavaScript provides (and of each callback and Promise type), and fails with `ENAMETOOLONG` past 255 bytes. So the wire shape of a member provided from JavaScript is not always its parameter list:
  - two or more parameters: one generated struct `<Contract><Member>Arguments` with a field per parameter, passed as the single parameter `args`;
  - one parameter, a result, or a `Value<T>`: a generated struct (`<Contract><Member>Arguments`, `<Contract><Member>Result` or `<Contract><Member>Value`, one field `value` for the last two) only when the predicted file name of the direct shape passes 160 bytes.

  What a component writes (`useProvide(Orders, { showOrder(id) { … } })`) and the Swift and Kotlin API keep the contract's own parameters; the adapters and the generated TypeScript half pack and unpack. These struct names are reserved for every member: a contract type or another member that takes one is refused (`GENERATED_NAME_CONFLICT`). The shape is not part of the contract hash.
- What stays long after that (deeply nested types, very long names, mostly in a `Promise<…>` or `Value<…>` the host provides) is refused before nitrogen runs: `FILE_NAME_TOO_LONG` names the member and the file, when a predicted name passes 230 bytes (255 less a 25-byte margin for names the builds derive).
- An optional named union (`amount?: Amount`, `Promise<Amount | undefined>`) is a `Variant_…` type in nitrogen's code; the app-facing API keeps `Amount`.

## The package as a Nitro module

The package root is a Nitro module (`nitro.json`). Its `#nitro/*` import points at `nitrogen/generated`, which
`nitro-ui prepare` writes in the app and the package never ships.

The package ships no contract code: `generated/` holds only its README and a placeholder
`generated/specs/Contracts.nitro.ts`, and `nitrogen/generated` is empty. The placeholder is the registry the generator
writes for no contract (no `consume`/`provide` static), so `nitro-ui prepare` passes in an app that has the package
and has not generated yet; the native builds of the library still stop (below). `nitro-ui-contract generate`
replaces the placeholder.

## The native half

> **How the library reaches a host.** Two ways:
>
> - **In the binary `nuib package` builds.** For a React project with contracts, the XCFramework and the AAR carry
>   this library and the project's generated code. On iOS they are in the binary's one public module
>   (`brownfield.name`): the app imports that module and finds `Contracts`, `ContractError` and every generated
>   contract type there. On Android they are in the AAR, package `nitroui.brownfield.contract` for the runtime and the
>   generated types. A project without contract files gets binaries with nothing of this library. `nuib package`
>   runs the generator itself; the project declares this package in its `dependencies`.
> - **From source.** A host app that builds Nitro UI from source compiles this library too: `nitro-ui prepare` runs
>   nitrogen on the package, and the host's own Xcode and Gradle builds compile the library's Swift, Kotlin and C++
>   next to Nitro UI. The app imports `NitroBrownfieldContract` on iOS.

Its native code is built from three parts:

- the fixed runtime: `ios/Sources/NitroBrownfieldContract` (Swift) and `android/src/main/kotlin` (Kotlin), and its binding to the base: `ios/Base` and `android/nitro/kotlin`;
- the app's generated code under `generated/` (`specs`, `swift`, `kotlin`, `js`), written by `nitro-ui-contract generate`;
- nitrogen's output for `generated/specs`, under `nitrogen/generated`, written by `nitro-ui prepare`.

On iOS, `Package.swift` builds the facade `NitroBrownfieldContract` (pure Swift, what the app imports) and the core
`NitroBrownfieldContractCore` (nitrogen's code and the adapters) in one SwiftPM package. On Android,
`android/library` is the Gradle project `:nitro-ui-brownfield-contract`, and `android/nitro-ui.gradle` keeps Nitro UI's
`:runtime` from compiling the same Kotlin twice.

In the repository, `ios/Package.swift` and `android/build.gradle.kts` build the fixed runtime alone, for its unit
tests (`ios/Tests/README.md`); they are not part of the published package. `bun scripts/compile-fixture.ts` generates
the sample contracts of `test/generator/samples` into the package and compiles it as an app would, for the iOS
Simulator and for Android; `bun scripts/compile-fixture.ts reset` puts back what the package ships.

Until `nitro-ui-contract generate` has run into the package, the native builds stop with a message that names the
command:

- Xcode or SwiftPM, without `prepare`: the facade compiles `ios/NotGenerated`, whose `#error` names the command, and
  the package declares no other target.
- Gradle: `android/library/build.gradle.kts` throws a `GradleException` that names the command.

### In an app

- The app lists both `nitro-ui-brownfield` and `nitro-ui-brownfield-contract` as direct dependencies: `nitro-ui prepare`
  discovers native modules among the app's own dependencies only, and the library's native code depends on the base's.
- The library binds itself to the base; an app never calls a setup function. JavaScript binds when the package is
  imported. iOS binds at the first call into the library (`Contracts`, a generated consumer or a React provider): a
  statically linked Swift library has no initializer that runs earlier without a reference. Android binds at the
  first entry into the library, on the main thread, finding its binding to the base by name; there is no manifest
  provider. A first entry off the main thread binds nothing: a sync call, `current`, `provide` or
  `ProvidedValue.set` fails with `WrongThread`, and the next entry on the main thread binds; a Promise member, a
  member with no answer and `addListener` are posted to the main thread, never waited for, and bind there. An app may register its host providers at launch, before it configures the runtime.
- A minified Android app relies on the library's consumer keep rules (`android/library/consumer-rules.pro`), which
  keep what the runtime finds by name and what the engine calls through JNI; the AAR `nuib package` builds merges
  them.
- The explicit form takes the base's hosts directly: `screen.consume(Orders.self)` on a `SurfaceViewController` or a
  `SurfaceHostView` (iOS), `fragment.consume(Orders)` on any `SurfaceHost` (Android).

### Where an app's generated native half lives

The native half (`generated/specs`, `generated/swift`, `generated/kotlin` and nitrogen's `nitrogen/generated`) must sit
inside the library's own folder:

- `nitro-ui prepare` runs nitrogen in the module's folder and writes its output to `<module>/nitrogen/generated`, and
  the Android build reads that folder from the module's path (Nitro UI CLI, `generateModules` and `prepareAndroid`).
- The generated adapters use the runtime's package-internal Swift and internal Kotlin symbols, so they compile in the
  library's own SwiftPM package and Gradle module.

So the folder cannot be chosen by the app without a change to Nitro UI's CLI. An app installed from a registry has its
own copy of the library in `node_modules`, and `nitro-ui-contract generate` writes into it, before `nitro-ui prepare`
and every native build (a `postinstall` script is a good place):

```sh
nitro-ui-contract generate 'src/**/*.contract.ts' --js src/contracts/generated \
  --specs node_modules/nitro-ui-brownfield-contract/generated/specs \
  --swift node_modules/nitro-ui-brownfield-contract/generated/swift \
  --kotlin node_modules/nitro-ui-brownfield-contract/generated/kotlin
```

A reinstall of the package puts back the empty folders, so the command runs again after every install. Where the library is a
workspace source package shared by several apps, each app stages its own copy of the library and links
`node_modules/nitro-ui-brownfield-contract` to it. The example apps `examples/contract-ios` and `examples/contract-android` do this with `scripts/contracts.ts`.
