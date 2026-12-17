# Contributing

Nitro UI Brownfield is an independent, third-party library built on Nitro UI by Margelo. It is not made, sponsored or endorsed by Margelo. Contributions are welcome; this page says how the repository works. Maintainers review on a best-effort basis and no response time is promised.

## Prerequisites

Install the toolchain listed on the [requirements page](website/src/content/docs/start/requirements.mdx) (Xcode, JDK, Android SDK and NDK, Bun and the rest, with exact versions). Everything in this repository runs with Bun. The registry rig also needs Node 24 or newer.

## Layout

- `packages/`: the library (`nitro-ui-brownfield`: Swift facade, Kotlin, Nitro bindings, TypeScript surface registry), its CLI (`nitro-ui-brownfield-cli`, the `nuib` command, with the Nitro UI patch set), and the contract package (`nitro-ui-brownfield-contract`: the contract generator and its React runtime).
- `examples/`: one existing native app per platform plus the React project they load.
- `website/`: the documentation site (Astro with Starlight).
- `scripts/`: the local registry and pack audit, and the names check.
- `names.json`: the names (packages, native import, versions, URLs) that the Markdown files use. `README.md` and `INSTALL.md` walk through installing the library.

## Build, tests and typecheck

Install dependencies first with `bun install` at the repository root. That also applies the Nitro UI patch set to this checkout (`patchedDependencies` in the root `package.json`), which the library needs to build. Then, from the root:

```sh
bun run build        # builds every package
bun run test         # runs the tests of every package
bun run typecheck    # type-checks every package
```

The same three scripts exist in each package (`packages/nitro-ui-brownfield`, `packages/nitro-ui-brownfield-cli` and `packages/nitro-ui-brownfield-contract`), so you can run one package with `bun run --cwd packages/<name> test`. In every package `test` builds first and then runs `bun test`; the contract package builds the library before itself, because it compiles against the library's built `dist`.

The scripts have their own tests:

```sh
cd scripts/names && bun test
cd scripts/registry && bun install && bun test
```

## Local registry and pack audit

To check what a tarball contains, and to run a clean install against a registry on your machine, use the rig described in [scripts/registry/README.md](scripts/registry/README.md). It starts a local Verdaccio, publishes our packages to it only, and audits every tarball file by file. Nothing in it publishes to the public registry.

## Names check

The names check fails when a Markdown file still holds a placeholder written as a name in double braces, or a Swift or Kotlin snippet imports a module that contradicts `names.json`:

```sh
bun scripts/names/check.ts README.md INSTALL.md packages examples
```

## Patches against Nitro UI

This library needs changes that Nitro UI 0.6.1 does not contain. They are kept as patch files against the exact npm tarballs of Nitro UI 0.6.1, in `packages/nitro-ui-brownfield-cli/src/patches/set`, and our CLI applies them in the user's app. This repository does not carry copies of Nitro UI packages.

- A fix that belongs in Nitro UI itself goes to Nitro UI first, as an issue or pull request in its repository. Only after that do we carry it as a patch, with a link to the upstream report.
- A patch file is a derivative work of Nitro UI. New or changed patch files keep the notice in [NOTICE](NOTICE).
- A change to a patch file needs the manifest next to it (`manifest.json`, with each file's checksum and the tarball it was made against) to match, and the clean tarball plus the patches must give the expected tree.
- Each release supports exactly one Nitro UI version. Do not widen that range in a pull request.

## Commits

- Use [Conventional Commits](https://www.conventionalcommits.org/): `type(scope): summary`, with `!` or a `BREAKING CHANGE:` footer for breaking changes.
- Use a single scope, for example `fix(cli): ...`. Do not list several scopes.
- Use your own Git identity. Do not add `Co-Authored-By` lines or any AI attribution to commits or pull request descriptions.
- Write in plain prose and never use em dashes, in commits, pull requests, code comments and docs.
- Keep pull request descriptions short and concrete.
- Include a real caller with a new API when practical, and update the docs and the help text when you add or change a command, option or message.

## Formatting

Follow the existing style of the file you edit: two-space indentation in TypeScript, Kotlin and configuration files, and the conventions already used in the Swift sources. No formatter configuration is committed yet, so match the surrounding code rather than reformatting unrelated lines.

## Reporting a problem

Open an issue at https://github.com/gamitolab/nitro-ui-brownfield/issues. Include the library version, the exact Nitro UI version installed, the platform and toolchain versions, the steps to reproduce, and the output you saw. Do not paste secrets, tokens or personal paths. For a suspected security problem, do not open a public issue; use the private reporting channel the repository provides, if it has one enabled.
