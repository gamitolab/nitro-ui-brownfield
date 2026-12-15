# Nitro UI patches: `nuib patches`

This preview supports one Nitro UI version: 0.6.1, exactly. It needs changes that Nitro UI 0.6.1 does not have yet. They ship as patch files against the exact npm
tarballs, and this module applies them to your app. Bun applies them at `bun install` through `patchedDependencies`
in your root `package.json`. This module adds what Bun does not do on its own:

- it refuses to apply the patches unless the installed version is exactly the supported one;
- it refuses to overwrite a patch of yours;
- it checks the patched files by hash;
- it undoes exactly what it added.

Package names and versions are never hard-coded. They come from the manifest of the patch set.

## Commands

```
nuib patches install [--dry-run] [--no-install] [--app <dir>]
nuib patches verify  [--app <dir>]
nuib patches undo    [--dry-run] [--no-install] [--app <dir>]
nuib patches status  [--app <dir>]
```

| Command | What it does |
|---|---|
| `install` | 1. Reads every patched package's `package.json` in `node_modules`, in the hoisted, nested or isolated (`node_modules/.bun/...`) layout. If any package is not at exactly the supported version, it writes nothing and stops.<br>2. Refuses on conflicts (see below).<br>3. Writes the state file, then copies the patch files to `patches/nuib/`, then adds only the missing `patchedDependencies` entries. Every other byte of `package.json` stays as it was: key order, indentation, CRLF line endings and the trailing newline.<br>4. Runs `bun install`, or with `--no-install` tells you to run it.<br>5. Verifies the patched files.<br>A second run changes nothing and does not run `bun install`. |
| `verify` | Read-only. Prints one row per installed copy of each patched package and the npm tarball each patch was made against, then exits with one of the codes below. |
| `undo` | 1. Removes only the entries and files `install` added. Your own `patchedDependencies` entries and patch files stay, and so does any change you made to `package.json` after `install`.<br>2. Runs `bun install`.<br>3. Checks that the patched files are back to their original content.<br>4. Removes the state file.<br>It also works when the state is partial: an interrupted install, missing entries or files, or a missing state file. A second `undo` does nothing and exits 0. |
| `status` | Prints the same report as `verify` and always exits 0. |

After `install` or `undo`, run `nitro-ui prepare --clean`. The Nitro UI CLI copies `Package.swift` into
`.nitro/native/` instead of linking it, and it keeps native build caches that `--clean` removes. The Nitro UI 0.6.1
patches touch files under `src/` and `android/`, and one iOS source file
(`Sources/NitroUIRenderer/KeyboardInsets.swift` in `nitro-ui-renderer`): no `Package.swift`, no `*.nitro.ts` spec, no
file mode and no new top-level entry. So plain `nitro-ui prepare` may well be enough, but a native rebuild without
`--clean` has not been verified on 0.6.1, so `--clean` stays the step.

The iOS change is the fix proposed upstream in
[margelo/nitro-ui#1170](https://github.com/margelo/nitro-ui/issues/1170), which is open: without it, a surface that
reads the keyboard inset (`useKeyboardInset`, or a component that uses it) moves or squeezes the native views around
an embedded block. `nuib package` counts the patch files of your `patchedDependencies` in its engine cache key, so a
changed patch rebuilds the engine.

Commit `package.json`, `bun.lock` and `patches/nuib/`. A teammate's plain `bun install` then applies the same patches.

### `verify` exit codes

| Code | Meaning | What to do |
|---|---|---|
| 0 | Installed, and every patched file matches the manifest | Nothing |
| 3 | Not installed | `nuib patches install` |
| 4 | Partially applied, or the entries are present but `bun install` has not applied them | Run the command the message gives: `bun install` or `rm -rf node_modules && bun install` |
| 5 | Wrong version installed (or the package is missing) | Run the `bun add --exact ...` command the message gives |
| 6 | `package.json`, `patches/nuib/` and the state file disagree | `nuib patches install` to restore them, or `nuib patches undo` to remove them |
| 7 | A file copied into `.nitro/native/` is older than the patches | `nitro-ui prepare --clean` |
| 1 | Error: no patch set, unreadable `package.json`, missing `node_modules`, another package manager, a workspace member, failed `bun install` | Follow the message |
| 2 | Usage error | `nuib patches --help` |

`install` uses 5 for a wrong version, 8 for a conflict and 6 for a state left by another nuib version or by an
unfinished undo.

## Failure messages

Every expected failure prints one message that says what to do, without a stack trace:

- **Wrong version** (nothing is written): every package not at the supported version, and one command for all of them:
  ```
  nuib patches: this release of nuib supports Nitro UI 0.6.1 only. These packages are not at the supported version:
    nitro-ui-bundler: installed 0.3.0, supported 0.6.1
    nitro-ui-dev: installed 0.3.0, supported 0.6.1
    nitro-ui-navigation: installed 0.3.0, supported 0.6.1
    nitro-ui-renderer: installed 0.3.0, supported 0.6.1
    nitro-ui-runtime: installed 0.3.0, supported 0.6.1
  Nothing was changed. Install the supported versions with this one command (a dev dependency stays a dev dependency):
    bun add --exact nitro-ui-bundler@0.6.1 nitro-ui-dev@0.6.1 nitro-ui-navigation@0.6.1 nitro-ui-renderer@0.6.1 nitro-ui-runtime@0.6.1 nitro-ui-cli@0.6.1 nitro-ui-core@0.6.1 nitro-ui-glass@0.6.1
  It also moves nitro-ui-cli, nitro-ui-core and nitro-ui-glass: your app lists them at 0.3.0 and they are published from the same repository, so moving only the packages above can leave 0.3.0 copies of them installed.
  then run: nuib patches install
  ```
  `bun add` keeps a package that `package.json` lists under `devDependencies` there. The command also moves the other
  packages the app lists directly (dependencies and dev dependencies) that belong to the same release: their installed
  `package.json` names the same repository as the installed patched packages, and their installed version is one of the
  mismatching versions. No list of names is kept. A patched package installed at two versions reads
  `installed 0.6.1 and 0.3.0 (0.3.0 through <dependency>@<version>)`, naming the dependencies of the app that pull the
  old copy; one the command does not move gets its own line: upgrade it to a release made for Nitro UI 0.6.1. In Bun's
  isolated layout, a store entry `node_modules/.bun/<name>@<version>+<hash>` that `bun.lock` no longer lists (Bun leaves
  it behind after an upgrade) does not count as installed.
- **Your patch for the same package version:** `package.json already patches <name>@<version> with <path>. Bun allows one patch per package version, ...`
- **A file at our destination that is not ours:** `patches/nuib/<file> already exists and is not the file nuib installs ...`
- **Another package manager:** `this app has package-lock.json and no bun.lock. The Nitro UI patches are applied by Bun only ...`
- **Workspace member:** `<dir> has no bun.lock but <root> has: Bun reads patchedDependencies only from the root package.json. Run nuib patches with --app <root>.`
- **`bun install` failed:** prints the last 25 lines of Bun's output and the next step. A failed undo keeps the state file, so the next `undo` finishes the job.
- **Unreadable `package.json`:** `cannot read package.json: <reason> at line <n>. Nothing was changed.`

## The state file: `patches/nuib/state.json`

The state file records what `install` added, so that `undo` removes exactly that. Commit it. It contains no
timestamps, so a second install leaves it byte-identical.

```json
{
  "schema": "nuib.nitro-ui-patches.state/1",
  "label": "Nitro UI 0.6.1",
  "manifestSha256": "<sha256 of the shipped manifest.json>",
  "phase": "installed",
  "createdBlock": true,
  "createdDirectories": ["patches", "patches/nuib"],
  "keys": { "nitro-ui-renderer@0.6.1": "patches/nuib/nitro-ui-renderer@0.6.1.patch" },
  "files": { "patches/nuib/nitro-ui-renderer@0.6.1.patch": "<sha256>" },
  "packageJsonSha256Before": "<sha256 of package.json before the first install>"
}
```

Some fields need more explanation:

- `phase` is `installing` or `undoing` while a command runs. If a command stops partway, it stays that way, and the next `install` or `undo` resumes from it.
- `createdBlock` records whether `install` created the `patchedDependencies` block. If it did, `undo` removes the block once it is empty.
- `emptyBlock` appears when `package.json` had an empty `patchedDependencies` block before install. `undo` restores that block's exact text.

## The patch set: `set/manifest.json` and the patch files

The patch set lives in `src/patches/set/`, next to this README: five patch files for Nitro UI 0.6.1
(`nitro-ui-bundler`, `nitro-ui-dev`, `nitro-ui-navigation`, `nitro-ui-renderer`, `nitro-ui-runtime`) and their
manifest. A build without `set/manifest.json` fails every command with `this nuib build ships no Nitro UI patch set`.

```json
{
  "schema": "nuib.nitro-ui-patches/1",
  "label": "Nitro UI 0.6.1",
  "patches": [
    {
      "name": "nitro-ui-renderer",
      "version": "0.6.1",
      "file": "nitro-ui-renderer@0.6.1.patch",
      "sha256": "<sha256 of the patch file>",
      "tarball": { "sha256": "<of the npm tarball>", "sha1": "<dist.shasum>", "integrity": "<dist.integrity: sha512-...>" },
      "files": {
        "Sources/X.swift": { "before": "<sha256 or null>", "after": "<sha256 or null>" }
      }
    }
  ]
}
```

`null` means the file is absent: `before` is null for a file the patch adds, and `after` is null for a file it
deletes. Every command checks each patch file against its `sha256` before it acts.

Provenance is the exact version, the npm tarball checksums and the sha256 of each patch file. The manifest names no
commit of any repository: a manifest with a `source` field is refused, and so is one with any other schema id. `tarball` is optional; when present, `verify` and `status` print it, for example:

```
  nitro-ui-renderer@0.6.1: made against the npm tarball sha512-ues6RPe7cGpzV914Rn90s089WmI2gF4zdle1beruZHhfIGOpUQFGPApkDRFMSpR9sBsnZ2Z3p6ZH2RIRQNalUg==
```

The integrity is the same string Bun writes for that package in `bun.lock`.

### Regenerating the shipped set

The shipped files are the delivered cumulative patches, which are not part of this repository, minus the
test files those patches add inside a package. Rebuild them with:

```
bun src/patches/regenerate-set.ts --source <delivery directory> [--scratch <dir outside the repository>] [--tarballs <dir>]
```

`--source` names the directory that holds `cumulative/<name>@<version>.patch` and the tarball checksums
(`tarballs-<version>.tsv` and the table in its `README.md`; where both name a tarball they must agree). The tool:

1. downloads each npm tarball and stops if its sha256, sha1 or integrity differs from the recorded one;
2. unpacks it and applies the delivered patch with `git apply`: the reference tree;
3. removes from each patch the sections that **add** a test file inside the package (under a `test`, `tests` or
   `__tests__` directory, or named `*.test.*` or `*.spec.*`), and those files from the reference tree. A section that
   changes a test file the package already ships stays, so that file keeps compiling against the patched sources. For
   0.6.1 this removes `src/dev.test.ts` and `src/socketURL.test.ts` from the `nitro-ui-bundler` patch, removes
   `android/src/test/.../EmbeddedHostLayoutTest.kt` from the `nitro-ui-runtime` patch, and keeps the changes to
   `PredictiveBackTest.kt`, `ScrollViewTest.kt` and `SplashScreenTest.kt` in that patch;
4. builds the manifest, which checks that each distributed patch applies to the pristine tree with `git apply` and
   gives exactly the reference tree. If removing a test file breaks that, the tool stops and writes nothing.

It changes `set/` only when every step passed, and a second run writes the same bytes.

`test/shipped-set.test.ts` checks, always, that no shipped patch adds a test file and that no shipped file names a
commit of the repository it runs in. It fails when the shipped patches differ from the filtered delivered patches; it
compares them only when
`NUIB_PATCHES_SOURCE` names the delivery directory (absolute, or relative to the repository root); otherwise, or when
that directory is absent, the comparison is skipped and the test output says why.

### Building the manifest

The block that makes the patches builds the manifest with:

```
bun src/patches/build-manifest.ts --patches <dir of <name>@<version>.patch> \
  --pristine <dir>/<name>/ (unpacked npm tarballs) --patched <dir>/<name>/ (patched trees) --label "Nitro UI 0.6.1" \
  [--tarballs <dir of <name>-<version>.tgz>]
```

The tool checks, for every patch, that the pristine tree plus the patch (applied with `git apply`) is exactly the
patched tree. With `--tarballs`, it also checks that each tarball unpacks to exactly the pristine tree, and records
its hashes. It writes `manifest.json` next to the patches.

Rules for the patch files:

- Make them with `git diff --src-prefix=a/ --dst-prefix=b/` against the unpacked tarball, not with `bun patch --commit`: `git apply` rejects the deletions that `bun patch --commit` writes.
- Make one patch per `name@version`. Name a scoped package with `+` in place of `/`.
- Do not include binary files.
- Do not add new top-level entries to a package: `.nitro/native` links only `Package.swift`, `Sources`, `nitrogen/generated` and `android`.
- If a patch changes a `*.nitro.ts` spec, include the regenerated `nitrogen/generated/**` files in the patch.

## Limits

- **Bun only**, as Bun is what the Nitro UI CLI itself runs on. The entries go to the root `package.json`, because Bun ignores `patchedDependencies` in workspace members.
- `verify` hashes the files the patches touch. It does not hash the rest of the package.
- Nothing here builds native code. That the patched sources build, and that SwiftPM, Gradle and CMake rebuild correctly after a patch change, is not verified. `nitro-ui prepare --clean` is the safe step.
- The stale-copy check looks only at files that `nitro-ui prepare` copied into `.nitro/native/<package>/`. Linked entries always follow `node_modules`.
- Package managers other than Bun, Windows paths and file mode changes are not covered by the tests. The shipped
  patches change no file mode (the integration suite compares permission bits).
- The integration suites (`NUIB_PATCHES_INTEGRATION=1 bun test`) download from the public npm registry. One applies the
  shipped set to an app with the starter's dependencies in the hoisted and the isolated layout; it leaves out the
  starter's `postinstall: nitro-ui prepare`.
- Two `nuib patches` commands run at the same time on the same app are not guarded against each other.
