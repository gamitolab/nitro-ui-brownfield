import { describe, expect, test } from "bun:test";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { scratch } from "./helpers.ts";

// The release and audit decisions of the workflows live in ci-config.py; these tests run the real script against a
// scratch repository (the script reads the ci-config.json next to it and package directories under the root above).
const WORKFLOWS = join(import.meta.dir, "..", "..", "..", ".github", "workflows");
const SCRIPT = join(WORKFLOWS, "ci-config.py");

type Manifest = Record<string, unknown>;
type Entry = { id: string; publish?: boolean; allowNitrogenImports?: boolean; manifest: Manifest };

const base = (version = "1.2.3"): Entry => ({ id: "base", publish: true, manifest: { name: "base-lib", version } });
const tool = (version = "1.2.3"): Entry => ({ id: "tool", publish: true, manifest: { name: "base-tool", version } });
const addon = (version = "1.2.3", pin = "1.2.3"): Entry => ({
  id: "addon",
  publish: true,
  allowNitrogenImports: true,
  manifest: { name: "base-addon", version, dependencies: { "base-lib": pin, leftpad: "^1.0.0" } },
});

function repo(entries: Entry[]): string {
  const root = scratch("ci-config");
  const workflows = join(root, ".github", "workflows");
  mkdirSync(workflows, { recursive: true });
  copyFileSync(SCRIPT, join(workflows, "ci-config.py"));
  const packages = entries.map(({ id, publish, allowNitrogenImports }) => ({ id, dir: `packages/${id}`, publish, allowNitrogenImports }));
  writeFileSync(join(workflows, "ci-config.json"), JSON.stringify({ env: {}, packages, changes: {} }));
  for (const entry of entries) {
    mkdirSync(join(root, "packages", entry.id), { recursive: true });
    writeFileSync(join(root, "packages", entry.id, "package.json"), JSON.stringify(entry.manifest));
  }
  return root;
}

/** Puts a fake `npm` first on the PATH: `view <name>@<version> version` answers from `published`, anything else fails. */
function fakeNpm(published: string[], failing: string[] = []): { path: string; log: string } {
  const bin = scratch("fake-npm");
  const log = join(bin, "calls.log");
  const script = `#!/bin/sh
echo "$@" >> "${log}"
[ "$1" = view ] || { echo "fake npm: only view is allowed, got $1" >&2; exit 97; }
case " ${failing.join(" ")} " in *" $2 "*) echo "npm error code ECONNRESET" >&2; exit 1;; esac
case " ${published.join(" ")} " in *" $2 "*) echo "\${2##*@}"; exit 0;; esac
echo "npm error code E404" >&2
exit 1
`;
  writeFileSync(join(bin, "npm"), script);
  chmodSync(join(bin, "npm"), 0o755);
  return { path: `${bin}${delimiter}${process.env.PATH}`, log };
}

function config(root: string, args: string[], env: Record<string, string> = {}) {
  const proc = Bun.spawnSync(["python3", "-I", join(root, ".github", "workflows", "ci-config.py"), ...args], {
    cwd: root,
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  return { code: proc.exitCode ?? -1, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
}

describe("ci-config.py release-check", () => {
  test("passes when the tag is every publishable package's version and every internal pin is that version", () => {
    const r = config(repo([base(), tool(), addon()]), ["release-check", "--tag", "v1.2.3"]);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
  });

  test("names every package whose version is not the tag's, and every pin that is not", () => {
    const r = config(repo([base(), tool(), addon()]), ["release-check", "--tag", "v1.3.0"]);
    expect(r.code).toBe(1);
    expect(r.stderr.trim().split("\n")).toEqual([
      "release tag v1.3.0 (version 1.3.0) does not match base-lib (version 1.2.3)",
      "release tag v1.3.0 (version 1.3.0) does not match base-tool (version 1.2.3)",
      "release tag v1.3.0 (version 1.3.0) does not match base-addon (version 1.2.3)",
      'base-addon: dependencies.base-lib is "1.2.3", but it must be exactly "1.3.0", the version of release tag v1.3.0',
    ]);
  });

  test("fails for a pin on another publishable package that is not the tag's version, naming package, dependency and both versions", () => {
    const r = config(repo([base(), tool(), addon("1.2.3", "1.2.2")]), ["release-check", "--tag", "v1.2.3"]);
    expect(r.code).toBe(1);
    expect(r.stderr.trim()).toBe('base-addon: dependencies.base-lib is "1.2.2", but it must be exactly "1.2.3", the version of release tag v1.2.3');
  });

  test("a range, a workspace protocol or a peer pin that is not the exact version fails", () => {
    for (const pin of ["^1.2.3", "~1.2.3", "workspace:*", ">=1.2.3", "1.2.x"]) {
      const r = config(repo([base(), addon("1.2.3", pin)]), ["release-check", "--tag", "v1.2.3"]);
      expect(r.code).toBe(1);
      expect(r.stderr).toContain(`base-addon: dependencies.base-lib is "${pin}", but it must be exactly "1.2.3"`);
    }
    const peer: Entry = { id: "peer", publish: true, manifest: { name: "base-peer", version: "1.2.3", peerDependencies: { "base-lib": "^1.2.3" } } };
    const r = config(repo([base(), peer]), ["release-check", "--tag", "v1.2.3"]);
    expect(r.code).toBe(1);
    expect(r.stderr.trim()).toBe('base-peer: peerDependencies.base-lib is "^1.2.3", but it must be exactly "1.2.3", the version of release tag v1.2.3');
  });

  test("a dependency that is not a publishable package of this repository is not checked", () => {
    const unpublished: Entry = { id: "internal", manifest: { name: "internal-only", version: "9.9.9" } };
    const user: Entry = { id: "user", publish: true, manifest: { name: "base-user", version: "1.2.3", dependencies: { "internal-only": "^9.0.0", leftpad: "*" } } };
    expect(config(repo([base(), unpublished, user]), ["release-check", "--tag", "v1.2.3"]).code).toBe(0);
  });

  test("without a tag, a pin must be the version the other package has in the repository", () => {
    expect(config(repo([base(), addon()]), ["release-check"]).code).toBe(0);
    expect(config(repo([base(), addon()]), ["release-check", "--tag", ""]).code).toBe(0);
    const r = config(repo([base("1.2.4"), addon("1.2.3", "1.2.3")]), ["release-check"]);
    expect(r.code).toBe(1);
    expect(r.stderr.trim()).toBe('base-addon: dependencies.base-lib is "1.2.3", but it must be exactly "1.2.4", the version of base-lib in this repository');
  });

  test("the repository's own packages pin each other exactly", () => {
    const proc = Bun.spawnSync(["python3", "-I", SCRIPT, "release-check"], { stdout: "pipe", stderr: "pipe" });
    expect(proc.stderr.toString()).toBe("");
    expect(proc.exitCode).toBe(0);
  });
});

describe("ci-config.py unpublished", () => {
  test("prints every publishable directory, in config order, when none is on the registry", () => {
    const npm = fakeNpm([]);
    const r = config(repo([base(), tool(), addon()]), ["unpublished"], { PATH: npm.path });
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("packages/base\npackages/tool\npackages/addon\n");
    expect(readFileSync(npm.log, "utf8")).toBe("view base-lib@1.2.3 version\nview base-tool@1.2.3 version\nview base-addon@1.2.3 version\n");
  });

  test("leaves out a package whose exact version is on the registry, and says so", () => {
    const npm = fakeNpm(["base-lib@1.2.3"]);
    const r = config(repo([base(), tool(), addon()]), ["unpublished"], { PATH: npm.path });
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("packages/tool\npackages/addon\n");
    expect(r.stderr.trim()).toBe("base-lib@1.2.3 is already on the public registry; it is not published again");
  });

  test("asks with each package's own name and version", () => {
    const npm = fakeNpm(["base-lib@1.2.3", "base-addon@2.0.0"]);
    const r = config(repo([base("1.2.4"), addon("2.0.0", "1.2.4")]), ["unpublished"], { PATH: npm.path });
    expect(r.stdout).toBe("packages/base\n");
    expect(readFileSync(npm.log, "utf8")).toBe("view base-lib@1.2.4 version\nview base-addon@2.0.0 version\n");
  });

  test("prints nothing when every version is on the registry", () => {
    const npm = fakeNpm(["base-lib@1.2.3", "base-tool@1.2.3"]);
    const r = config(repo([base(), tool()]), ["unpublished"], { PATH: npm.path });
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("fails, and prints no directory, when the registry answer is neither the version nor not found", () => {
    const npm = fakeNpm([], ["base-tool@1.2.3"]);
    const r = config(repo([base(), tool(), addon()]), ["unpublished"], { PATH: npm.path });
    expect(r.code).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("cannot tell whether base-tool@1.2.3 is on the public registry");
  });
});

describe("ci-config.py audit-flags", () => {
  test("prints the opt-in with the package name, one argument per line, only for a package the config opts in", () => {
    const r = config(repo([base(), tool(), addon()]), ["audit-flags"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("--allow-nitrogen-imports\nbase-addon\n");
  });

  test("prints nothing when no package opts in", () => {
    const r = config(repo([base(), tool()]), ["audit-flags"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("");
  });

  test("in this repository only the contract package opts in", () => {
    const proc = Bun.spawnSync(["python3", "-I", SCRIPT, "audit-flags"], { stdout: "pipe", stderr: "pipe" });
    expect(proc.exitCode).toBe(0);
    expect(proc.stdout.toString()).toBe("--allow-nitrogen-imports\nnitro-ui-brownfield-contract\n");
  });
});

describe("ci-config.py existing modes", () => {
  test("packages and publishable keep their output", () => {
    const root = repo([base(), { id: "internal", manifest: { name: "internal-only", version: "1.0.0" } }, addon()]);
    expect(config(root, ["packages"]).stdout).toBe('[{"id":"base","dir":"packages/base"},{"id":"internal","dir":"packages/internal"},{"id":"addon","dir":"packages/addon"}]\n');
    expect(config(root, ["publishable"]).stdout).toBe("packages/base\npackages/addon\n");
  });
});
