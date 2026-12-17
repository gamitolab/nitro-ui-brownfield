# nuib check

`nuib check` is the command the React team and CI run on every pull request. It never builds native code and needs
no device. It runs five checks and reports every problem at once:

| Check | What it does |
| --- | --- |
| types | Runs the project's own TypeScript: `tsc --noEmit -p tsconfig.json --pretty false` from the project directory, using `node_modules/.bin/tsc` of the project or the nearest enclosing directory. No `tsconfig.json`: skipped, and the report says so. A `tsconfig.json` with no `tsc` installed: fails. |
| contract | Reads every `registerSurface` call and its props with the same reader as `nuib package`. Every prop that does not fit in JSON is reported with file, line, column, surface and property. For a project with contracts (see the README, Contracts), also the contract generator's diagnostics and the name collisions `nuib package` refuses: a contract, a type it declares or a type the generator writes for it (`<Contract>Provider`, `<Contract>Consumer`, `<Contract>Functions`) that takes the name of a surface's type, of `brownfield.name`, of a base API type, or a word the iOS facade barrier refuses. |
| diff | Compares the contract (and the artifact's identity and minimums) with the previous manifest and classifies each difference (table below). |
| version | Proposes the next version from the diff and checks `brownfield.version` (the Maven version) against it. |
| size | Compares the sizes of the current packaged manifest (from `nuib package`) with the previous manifest's, per layer and per iOS slice or Android ABI. |

## Usage

```sh
nuib check                                        # the last published manifest of brownfield.registry, if any
nuib check --registry ../../build/nuib-registry    # the same, from another registry
nuib check --against last/manifest.json           # compare with a given manifest
nuib check --against last/manifest.json --max-size-increase 500KB
nuib check --against last/manifest.json --json    # one JSON document for CI
```

| Option | Meaning |
| --- | --- |
| `--against <manifest.json>` | The previous manifest. A file that cannot be read is an error (exit 1), not "no previous manifest". Overrides the registry. |
| `--registry <dir>` | The local registry of `nuib publish` (default: `brownfield.registry`, relative to the project). |
| `--manifest <manifest.json>` | The current packaged manifest. Default: `<project>/.nuib/out/manifest.json` when it exists. An explicit file that cannot be read is an error; a default one that cannot be read only skips size, with the reason. |
| `--max-size-increase <limit>` | Fail when a shipped figure grows by more: bytes (`2048`), `KB` or `MB` (1024-based), or a percentage (`5%`). |
| `--json` | Print one JSON document (schema `nuib.check/1`) on stdout and nothing else. |
| `--project <dir>` | The React project (default: the current directory). |

Without `--against`, the previous manifest is the last published one in the registry (`--registry`, else
`brownfield.registry`; `registrySource` in `src/publish/registry.ts`, a `PreviousManifestSource`): the manifest of the
highest published version that is not newer than `brownfield.version`. Once the configured version is published it
is its own previous manifest, so the check shows what changed since that publication (an unbumped version with a
contract change is then a warning for an additive change and a failure for a breaking one). Versions newer than the
configured one belong to a later line and are ignored. With no registry, or nothing published at or below the
configured version, there is no previous manifest: the report says so, lists every surface as new, and does not
check the version policy or size. See [publish.md](publish.md).

Only manifests of schema `nuib.manifest/6` are read (`parseManifest` in `src/manifest.ts`). Any other schema,
a format written by an older nuib included, is refused, also for the default packaged manifest, with the file, the schema found,
the schema expected and the command to package again (`nuib package`); `nuib check` exits 1.
The previous manifest's contract hash is not re-checked.

## Classification

The versioning table and the cases it does not list. "Source" says whether the rule is a row of that table (`map`) or a
decision of this command (`decision`). Where the table is silent, the safer reading is taken: a change is breaking when a native call site
could stop compiling or change meaning. All rules follow what the generated facade exposes: a surface's props are
parameters only; a nested object's members are parameters of its initializer and public properties; a literal union
is a Swift `enum: String, CaseIterable` and a Kotlin `enum class`.

| Change in React | Kind | Impact | Source | Why |
| --- | --- | --- | --- | --- |
| New surface | `surface-added` | additive | map | A new type; nothing breaks. |
| New optional prop, after every existing prop | `prop-added-optional` | additive | map | A parameter with a default value. |
| New required prop | `prop-added-required` | breaking | map | Every call must pass it. |
| Prop type changed (including an array's element) | `prop-type-changed` | breaking | map | Calls pass the old type. |
| Surface removed (a rename is a removal plus an addition) | `surface-removed` | breaking | map | Every use of its type stops compiling. |
| Only internal code | none | patch | map | The contract is identical. |
| New engine (Nitro UI version or native code) | engine report | follows the contract | map | The version is the one the contract asks for, plus a size notice. |
| New optional prop before an existing prop | `prop-inserted-optional` | breaking | decision | Positional Kotlin calls shift (order is part of the contract). |
| Prop removed (a rename is a removal plus an addition) | `prop-removed` | breaking | decision | Calls that pass it stop compiling. |
| Optional prop made required | `prop-made-required` | breaking | decision | Calls that omit it stop compiling. |
| Required surface prop made optional | `prop-made-optional` | additive | decision | The parameter gains a default; every call still compiles. |
| Required member of a nested object made optional | `prop-made-optional` | breaking | decision | The member is also a public property: code that reads it gets an optional. |
| Props reordered | `props-reordered` | breaking | decision | Swift labels and positional Kotlin calls follow declaration order. |
| Literal-union member added | `enum-value-added` | breaking | decision | An exhaustive `switch` (Swift) or `when` (Kotlin) over the enum stops compiling. |
| Literal-union member removed | `enum-value-removed` | breaking | decision | Code that uses the case stops compiling. |
| Literal-union members reordered | `enum-values-reordered` | breaking | decision | `allCases`, `entries` and `ordinal` change meaning. |
| Named type renamed (union or object) | `type-renamed` | breaking | decision | Code that names the type stops compiling. |
| Artifact renamed (`brownfield.name`) | `artifact-renamed` | breaking | decision | The module and package the app imports change. |
| Maven group or artifact changed | `android-coordinate-changed` | breaking | decision | The app's dependency line no longer resolves. |
| iOS minimum or `minSdk` raised | `ios-minimum-raised`, `android-min-sdk-raised` | breaking | decision | The app's build catches it; check catches it first. Lowering one breaks nobody. |
| A platform in the previous manifest that the `brownfield` key no longer configures | `platform-removed` | breaking | decision | The apps of that platform lose their dependency. Adding a platform breaks nobody. |
| New contract (`contract.channels`) | `contract-added` | additive | decision | A new type; nothing breaks. |
| Contract changed (its hash) | `contract-changed` | breaking | decision | Both sides of a contract are compiled against its hash: native code written or built against the previous contract no longer matches it. |
| Contract removed (a rename is a removal plus an addition) | `contract-removed` | breaking | decision | Every use of its types stops compiling. |

Nested objects are compared with the same rules, with paths such as `address.city`; array elements as `tags[]`.
Contracts are compared by name and by the hash the contract library's generator gives each one; their changes have
no `surface` and no `path` (`null` in JSON), and the contract's name is in `detail`. A previous manifest written
before contracts were listed has none, so every contract is new.

The hashes come from the contract files, so the check does not need the generated contract code. When the code on
disk is not what the contract files give (always so in a fresh checkout, before `nuib package`), `nuib check` prints
one notice line on stderr that starts with `nuib check: contracts are not up to date` and names the files
(`missing:`, `stale:` or `left over:`). It is not a finding: the report, its JSON and the exit code do not change.
`nuib package` writes that code; `nuib check` never does.

## Version policy

The level the diff needs: **major** if any change is breaking, **minor** if any is additive, **patch** otherwise.
The proposal bumps the previous version's matching position and drops any prerelease tag.

| | 1.x and later | 0.x |
| --- | --- | --- |
| breaking | 1.2.3 → 2.0.0 | 0.1.0 → 0.2.0 |
| additive | 1.2.3 → 1.3.0 | 0.1.0 → 0.1.1 |
| internal only | 1.2.3 → 1.2.4 | 0.1.0 → 0.1.1 |

0.x follows the caret convention (npm, Cargo): while the major is 0, the minor is the breaking position and the patch
covers additions and internal changes; the report says so ("needs a major bump (0.x: minor)"). Going to 1.0.0 always satisfies a break. A prerelease of the needed version
counts as that version (`2.0.0-beta.1` satisfies a break from 1.2.3).

Against the configured `brownfield.version`:

| Configured version | Result |
| --- | --- |
| Lower than the previous version | fails (version policy) |
| A break without a major bump (0.x: without a minor bump) | fails: a broken contract without a major bump |
| An addition or internal change with a smaller bump, or none | warning |
| A bump larger than needed | warning |
| The needed bump | ok |

## Engine

When a packaged manifest of the same artifact and variant exists, the engine hashes per platform are compared.
Otherwise the previous manifest's `nitroUIVersion` is compared with the Nitro UI installed in the project
(changes in native modules are only seen through the hashes). An engine change does not change the version level; it
adds a size notice.

## Size

All layers of every slice and ABI are listed with the difference. The threshold applies to the figures that ship: the
iOS slice `binary`, the Android `aar` and each ABI's `runtimeLibrary`. A slice or ABI on one side only is reported as
added or removed and is not checked against the threshold. Sizes are not compared when there is no packaged manifest
(nuib check never builds), when it is for another artifact or variant, or when one side has no sizes for a platform. A
packaged manifest whose contract hash differs from the sources is compared with a "stale" note.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Every check passed (warnings allowed). |
| 1 | Usage or configuration error, or a previous manifest that cannot be read. |
| 4 | Type errors. |
| 8 | Contract errors. |
| 16 | Version policy. |
| 32 | Size threshold. |

When several checks fail, the code is their sum (types and contract: 12). When the contract cannot be read, the diff
and the version policy are skipped.

## JSON output (`nuib.check/1`)

Every key is always present, in this order; a value that does not apply is `null` or an empty list.

```json
{
  "schema": "nuib.check/1",
  "project": "/path/to/project",
  "artifact": { "name": "HostUI", "version": "0.1.0" },
  "status": "failed",
  "exitCode": 16,
  "failures": ["version"],
  "types": { "status": "ok", "command": ["…/tsc", "--noEmit", "-p", "tsconfig.json", "--pretty", "false"], "errors": [], "note": null },
  "contract": { "status": "ok", "hash": "02b4…", "surfaces": ["Cart", "Counter"], "errors": [] },
  "previous": { "source": "file last/manifest.json", "name": "HostUI", "version": "0.1.0", "variant": "release", "schema": "nuib.manifest/6" },
  "diff": {
    "status": "compared",
    "level": "major",
    "changes": [{ "kind": "surface-removed", "impact": "breaking", "surface": "Legacy", "path": null, "detail": "…", "source": "map" }],
    "notes": []
  },
  "engine": { "status": "same", "basis": "nitro-ui-version", "details": [], "notice": null },
  "version": { "status": "failed", "previous": "0.1.0", "configured": "0.1.0", "level": "major", "proposed": "0.2.0", "actual": "none", "messages": ["…"] },
  "size": { "status": "skipped", "threshold": null, "entries": [], "notes": ["…"] }
}
```

- `types.errors[]`: `file`, `line`, `column`, `code`, `message` (the first four are null when tsc gave no location).
- `contract.errors[]`: `file`, `line`, `column`, `surface`, `property`, `message` (`property` is null for a
  surface-level problem).
- `diff.status`: `compared`, `no-previous` (every surface listed as `surface-added`, `level` null) or `skipped`.
- `engine.basis`: `engine-hash`, `nitro-ui-version` or null.
- `version.actual`: `major`, `minor`, `patch`, `none` or `lower`.
- `size.entries[]`: `platform`, `unit` (slice, ABI or `aar`), `layer`, `previous`, `current`, `delta`, `percent`,
  `change` (`same`, `grew`, `shrank`, `added`, `removed`), `shipped`, `exceeds` (true or false for a shipped figure
  that grew when a threshold was given, otherwise null).
