# Local registry rig

A local npm registry (Verdaccio 7, run on Node 24+) and three commands around it: `publish-local`, a pack `audit`, and `leaks`, a scan of native artifacts for build-machine paths. It exists so a clean-room install can resolve our packages from this machine. Nothing here ever publishes to the public registry.

This directory is standalone: its own `package.json` and `bun.lock`, outside the monorepo workspaces.

```sh
cd scripts/registry
bun install          # Verdaccio and test types, into this directory only
bun test             # unit and registry tests (offline, random port, temp storage)
```

All commands run as `bun src/cli.ts <command>` from this directory. Exit codes: `0` ok, `1` findings or a failed operation, `2` usage error (including a non-local registry URL).

## 1. The registry: `start`, `status`, `stop`

```sh
bun src/cli.ts start  --port 4873 [--home <dir>] (--offline | --local <name-or-pattern>... | --list <file>)
bun src/cli.ts status --port 4873
bun src/cli.ts stop   --port 4873 [--home <dir>]
```

- Binds `127.0.0.1` only. `--home` holds `config.yaml`, `storage/`, `htpasswd`, `verdaccio.pid` and `verdaccio.log`; default `$TMPDIR/local-registry-<port>`. A home inside the repository is refused.
- A second `start` on a busy port fails with `port <n> on 127.0.0.1 is already in use`.
- `stop` sends SIGTERM to the recorded Verdaccio process (it checks the pid is Verdaccio first), waits for it to exit and for the port to be free. Stopping when nothing runs prints `not running` and exits 0; if the home has no running registry but the port is still in use, it exits 1 and asks for the `--home` used at start. Storage is kept; delete the home directory yourself when done.

**Proxy decision.** By default, reads of packages that are not ours are proxied to `https://registry.npmjs.org/`, because a consumer also needs Nitro UI's own packages, React and the rest. The proxy is read only: Verdaccio stores every publish in local storage and has no way to forward a publish to an uplink.

**Our names never leave this machine.** With the proxy on, `start` requires the local set: names given with `--local`, the names of the packages in `--list`, or prefix patterns such as `--local '@scope/*'`, `--local '@scope/ui-*'` or `--local 'my-prefix-*'` (one trailing `*`, nothing else glob-like). Names in the local set get a package block without `proxy`, so Verdaccio never asks the uplink for them: a local name that is not published yet answers 404 from the local registry. Starting with the proxy on and no local set fails and names the two ways out: declare the names, or `--offline`. `--offline` removes the uplink entirely; most tests use it.

`start` records the local set in `<home>/local-set.json` (port, proxy on or off, uplink, local entries) and writes `$TMPDIR/local-registry-<port>.home` pointing at the home; `stop` removes the pointer.

The environment variable `LOCAL_REGISTRY_TEST_UPLINK` replaces the uplink with a fake registry, for tests only; it must be on `127.0.0.1`, `localhost` or `[::1]`.

## 2. `publish-local`

```sh
bun src/cli.ts publish-local --registry http://127.0.0.1:4873/ [--home <dir>] [--list packages.json] [dir...] \
  [--staging <dir>] [--tag latest] [--force-unpublish-local]
```

- Before packing and before any request, it reads the local set of the target registry (from `--home`, or the home recorded for that port) and refuses a package whose name is not in it when the registry proxies; the message gives the `stop` and `start --local <name>` commands that declare it. With an `--offline` registry there is no restriction. With no record, a record for another port, or no live Verdaccio started from that home, it refuses (exit 1) and asks for the `--home` used at start.

- `--registry` is required and must be on `127.0.0.1`, `localhost` or `[::1]`; anything else exits 2 before packing.
- Each directory is packed with `bun pm pack --ignore-scripts` into the staging directory (default: a new temp dir), and the tarball is published with `npm publish` using a throwaway npm config: a token for a user created on the local Verdaccio through its HTTP API, an explicit `--registry`, and empty user and global configs. `~/.npmrc` is never read or written, and no `npm login` runs.
- A tarball whose `publishConfig.registry` is not local is refused.
- Idempotent: when the registry already has `name@version` with the same `sha512` integrity, it prints `unchanged`. A different tarball under the same version fails and names `--force-unpublish-local`, which unpublishes that version from the local registry and publishes again (`replaced`).
- The package list is data, never code: positional directories, or `--list <file>` with `{ "packages": ["../../packages/a", "..."] }`, paths relative to the file.

## 3. `audit`

```sh
bun src/cli.ts audit [dir...] [--list <file>] [--tarball <file>]... [--json] \
  [--require-compiled] [--require-node-bin] [--allow-nitrogen-imports <name>]... \
  [--max-size 10mb] [--source-maps deny|allow] \
  [--deny-config <file>] [--snapshot-dir <dir> [--update-snapshot]]
```

Packs each directory (or reads `--tarball`), reads the tarball itself, and prints every file with its size, the manifest fields that matter, and the findings. `--json` prints one JSON document on stdout. All findings are collected; any error finding exits 1.

| Rule id | Fails when |
| --- | --- |
| `manifest-missing` | no `package.json` in the tarball |
| `private-package` | `private: true` |
| `entry-missing` | an `exports`, `imports` (`./` targets), `main`, `module`, `types` or `bin` target is not in the tarball (`*` patterns supported). One exception, for `imports` only and only for a package named with `--allow-nitrogen-imports <name>` (repeatable): a target under `nitrogen/generated/` is accepted when the tarball has a `nitro.json` at its root and holds no file under `nitrogen/generated/`. Such a package is a Nitro module that ships no nitrogen output: `nitro-ui prepare` writes that folder in the app. A package that is not named gets the finding, so a package that ships its nitrogen output fails when that folder is missing from its tarball. A named package that ships any nitrogen output, or has no `nitro.json`, gets the finding too |
| `exports-typescript-source` | with `--require-compiled`: an `exports`, `main` or `module` target is `.ts`/`.tsx` source (`.d.ts` is fine) |
| `bin-not-node` | with `--require-node-bin`: a bin's first line is not a Node shebang |
| `license-missing`, `repository-missing` | manifest field absent |
| `manifest-npm-fix` | npm would rewrite a manifest field at publish: the rule writes the packed manifest to a scratch directory, runs npm's own fixer there (`npm pkg fix --offline`, the same steps `npm publish` applies before it sends the manifest), and reports every field that changed with its current and corrected value. Covers what `npm pkg fix` covers: `bin` (string or array form, a leading `./`, absolute or `..` paths, a command name with a path separator), `name`, `version`, `repository` (string form, a URL hosted-git-info rewrites), dependency fields, `bundleDependencies`, `scripts` paths. It does not cover the silent normalization `npm publish` applies after that (`prepare`), and needs `npm` on the `PATH`; without it the rule fails. No network is used |
| `license-file-missing` | no `LICENSE`/`LICENCE` file at the tarball root |
| `dependency-not-exact` | a `dependencies` or `optionalDependencies` range is not an exact version (`npm:` aliases are checked on their version) |
| `dependency-workspace-protocol`, `dependency-catalog-protocol` | the packed manifest keeps `workspace:` or `catalog:`, or the source manifest used them and the packer rewrote them (reported so the rewrite is reviewed) |
| `denied-file` | a file matches the deny list: tests, fixtures, mocks, working notes (`notes/`, `drafts/`), `.env*`, keystores and key material, logs, `.DS_Store`, AppleDouble `._*`, `node_modules`, Gradle and Xcode caches, and source maps unless `--source-maps allow` |
| `tarball-too-large` | packed size over `--max-size` (default 10 MiB) |
| `snapshot-missing`, `snapshot-changed` | with `--snapshot-dir`: no snapshot yet, or a path was added or removed since it was written |

`--deny-config` takes `{ "deny": [{ "pattern": "glob", "reason": "..." }], "allow": ["glob"], "replaceDefaults": false, "sourceMaps": "deny" }`.

**Snapshots.** `--snapshot-dir <dir> --update-snapshot` writes `<dir>/<name>.files`, one sorted path per line. Review it file by file once and commit it. Later runs with `--snapshot-dir <dir>` fail on every added or removed path; sizes are shown in the report but not compared.

## 4. `leaks`: build-machine paths in native artifacts

```sh
bun src/cli.ts leaks <path>... [--forbid <text>]... [--json]
ARTIFACT_LEAK_FORBID="<repository folder>,<user name>" bun src/cli.ts leaks <out>/android/maven <out>/ios <out>/symbols
```

Scans what `nuib package` produces before it is published: an `.aar`, a Maven directory, an `.xcframework` or a zip of one, a `symbols` directory, or any file or directory. It reads every file and searches the raw bytes (text and binary alike; a superset of `strings`), and opens what it can open at any depth: zip, jar and AAR entries (a `.so` inside an AAR inside a Maven directory, a jar inside an AAR, a zipped XCFramework), gzip, and zlib-compressed ELF debug sections. Archives are recognised by their bytes, not their extension, and read in memory: nothing is unpacked to disk and no `unzip` or `strings` binary is needed. Symbolic links are not followed; their target text is checked.

| Rule id | Fails on |
| --- | --- |
| `home-directory` | an absolute home path that names a user: `/Users/` or `/home/` followed by a name (the shared system folder is not one) |
| `temporary-directory` | `/var/folders/` or `/private/var/folders/` (macOS per-user temporary directories) |
| `windows-home` | a drive letter, `:`, then `Users` between slashes or backslashes |
| `forbidden` | each `--forbid` value and each entry of `ARTIFACT_LEAK_FORBID` (comma or newline separated), case-insensitive. Use them for the repository folder name and the user name; nothing of the kind is hard-coded |
| `unreadable` | content it found and could not open (an encrypted entry, an unknown zip method, a broken archive, a zstd-compressed ELF section): the check fails rather than pass what it could not see |

Each finding names the file (`!/` separates an archive and its entry or an ELF section), the byte offset inside the innermost entry, the rule and the printable text around the match. Exit `0` when there is none, `1` with findings, `2` for a usage error (no path, a path that does not exist). `--json` prints `{ ok, files, entries, bytes, findings }`.

`nuib package` runs the same scanner (the implementation lives in `packages/nitro-ui-brownfield-cli/src/platform/leaks.ts`, so the CLI ships it) as the last step of each platform, before the output moves into place: the release variant fails on a finding, the dev variant warns. It also forbids the project's and the workspace's absolute paths and the home directory, and reads `ARTIFACT_LEAK_FORBID`. Before a release, run this command over the whole output with `ARTIFACT_LEAK_FORBID` naming the repository folder and the user name, which the packaging step does not guess.

Not covered: UTF-16 text and compressed Mach-O sections (Apple toolchains do not compress dSYMs).

## 5. Clean-room sequence

```sh
# 1. Start the registry; our names stay local and are never asked of the public registry
#    (with the proxy on, --list or --local is required; --offline is the alternative)
bun src/cli.ts start --port 4873 --list path/to/packages.json

# 2. Audit, then publish our packages to it (for a Nitro module package that ships no nitrogen output, add
#    --allow-nitrogen-imports <its name> to the audit; see the entry-missing rule)
bun src/cli.ts audit --list path/to/packages.json --require-compiled --require-node-bin
bun src/cli.ts publish-local --registry http://127.0.0.1:4873/ --list path/to/packages.json

# 3. In the empty consumer directory, point the package manager at it
#    npm: .npmrc                          Bun: bunfig.toml
#    registry=http://127.0.0.1:4873/      [install]
#                                         registry = "http://127.0.0.1:4873/"

# 4. Stop it when done
bun src/cli.ts stop --port 4873
```

The list file path above is an example; the list of packages lives in a data file, not in this code. Neither npm nor Bun on this machine sets a minimum release age today, so a version published a minute ago installs; if a consumer machine sets one, the clean-room `.npmrc` or `bunfig.toml` must exempt the local registry.
