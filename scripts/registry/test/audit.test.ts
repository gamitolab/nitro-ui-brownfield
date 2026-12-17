import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanPackage, makePackage, makeTarball, makeWorkspace, runCli, scratch } from "./helpers.ts";

// A working note inside a package.
const WORKING_NOTE = "notes/todo.md";

type Finding = { rule: string; severity: string; message: string; path?: string };
type Report = {
  name: string;
  version: string;
  ok: boolean;
  tarball: { path: string; size: number; unpackedSize: number; integrity: string; fileCount: number };
  files: { path: string; size: number }[];
  manifest: Record<string, unknown>;
  findings: Finding[];
};

function audit(dir: string, ...flags: string[]) {
  const staging = scratch("staging");
  const result = runCli(["audit", dir, "--staging", staging, "--json", ...flags]);
  let parsed: { ok: boolean; packages: Report[] } | undefined;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    throw new Error(`stdout is not JSON (exit ${result.code}):\n${result.stdout}\n${result.stderr}`);
  }
  const report = parsed!.packages[0]!;
  return { ...result, report, rules: report.findings.map((f) => f.rule) };
}

describe("audit: clean package", () => {
  test("passes with exit 0, lists every file with its size and the manifest fields", () => {
    const dir = cleanPackage();
    const { code, report, rules } = audit(dir, "--require-compiled");
    expect(rules).toEqual([]);
    expect(code).toBe(0);
    expect(report.ok).toBe(true);
    expect(report.files.map((f) => f.path).sort()).toEqual(
      ["LICENSE", "dist/index.d.ts", "dist/index.js", "package.json"].sort(),
    );
    expect(report.files.find((f) => f.path === "dist/index.js")?.size).toBe(20);
    expect(report.tarball.fileCount).toBe(4);
    expect(report.tarball.size).toBeGreaterThan(0);
    expect(report.tarball.integrity).toMatch(/^sha512-/);
    for (const key of ["name", "version", "private", "exports", "main", "types", "bin", "files", "repository", "license", "dependencies"]) {
      expect(report.manifest).toHaveProperty(key);
    }
  });

  test("human output shows a file table and PASS", () => {
    const dir = cleanPackage();
    const result = runCli(["audit", dir, "--staging", scratch("staging")]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("dist/index.js");
    expect(result.stdout).toContain("PASS");
  });
});

describe("audit: rules", () => {
  test("private-package", () => {
    const { code, rules, report } = audit(cleanPackage({ private: true }));
    expect(rules).toContain("private-package");
    expect(code).toBe(1);
    expect(report.files.length).toBe(4);
  });

  test("entry-missing for exports, main, types and bin", () => {
    const dir = cleanPackage({
      exports: { ".": "./dist/missing.js", "./feature": { import: "./lib/f.js" } },
      main: "./dist/nope.js",
      types: "./dist/nope.d.ts",
      bin: { tool: "./bin/tool.js" },
    });
    const { code, report } = audit(dir);
    const missing = report.findings.filter((f) => f.rule === "entry-missing").map((f) => f.path);
    expect(missing).toEqual(
      expect.arrayContaining(["dist/missing.js", "lib/f.js", "dist/nope.js", "dist/nope.d.ts", "bin/tool.js"]),
    );
    expect(code).toBe(1);
  });

  test("entry-missing understands export patterns with *", () => {
    const ok = cleanPackage({ exports: { "./*": "./dist/*.js" } });
    expect(audit(ok).rules).not.toContain("entry-missing");
    const bad = cleanPackage({ exports: { "./*": "./lib/*.js" } });
    expect(audit(bad).rules).toContain("entry-missing");
  });

  describe("entry-missing: an imports target that nitrogen writes in the app", () => {
    const NITROGEN_IMPORT = { "#nitro/*": "./nitrogen/generated/shared/javascript/*.cjs" };
    const moduleFiles = ["dist", "LICENSE", "nitro.json"];
    // The opt-in names the package it applies to.
    const OPT_IN = ["--allow-nitrogen-imports", "module-pkg"];
    const modulePackage = (overrides: Record<string, unknown>, extra: Record<string, string> = {}) => cleanPackage({ name: "module-pkg", ...overrides }, extra);

    test("is accepted when the caller opts the package in, its root has a nitro.json and it ships no nitrogen output", () => {
      const dir = modulePackage({ imports: NITROGEN_IMPORT, files: moduleFiles }, { "nitro.json": "{}\n" });
      const { code, rules, report } = audit(dir, "--require-compiled", ...OPT_IN);
      expect(report.name).toBe("module-pkg");
      expect(report.files.map((f) => f.path)).toContain("nitro.json");
      expect(rules).toEqual([]);
      expect(code).toBe(0);
    });

    test("fails for the same package without the opt-in", () => {
      const dir = modulePackage({ imports: NITROGEN_IMPORT, files: moduleFiles }, { "nitro.json": "{}\n" });
      const { code, report } = audit(dir, "--require-compiled");
      expect(report.findings.map((f) => [f.rule, f.path])).toEqual([["entry-missing", "nitrogen/generated/shared/javascript/*.cjs"]]);
      expect(code).toBe(1);
    });

    test("fails when the opt-in names another package", () => {
      const dir = modulePackage({ imports: NITROGEN_IMPORT, files: moduleFiles }, { "nitro.json": "{}\n" });
      const { code, rules } = audit(dir, "--allow-nitrogen-imports", "another-pkg");
      expect(rules).toEqual(["entry-missing"]);
      expect(code).toBe(1);
    });

    test("the opt-in applies to the named package only, in one run over two packages", () => {
      const optedIn = modulePackage({ imports: NITROGEN_IMPORT, files: moduleFiles }, { "nitro.json": "{}\n" });
      const other = cleanPackage({ name: "other-pkg", imports: NITROGEN_IMPORT, files: moduleFiles }, { "nitro.json": "{}\n" });
      const result = runCli(["audit", optedIn, other, "--staging", scratch("staging"), "--json", ...OPT_IN]);
      const reports = (JSON.parse(result.stdout) as { packages: Report[] }).packages;
      expect(reports.map((r) => [r.name, r.findings.map((f) => f.rule)])).toEqual([
        ["module-pkg", []],
        ["other-pkg", ["entry-missing"]],
      ]);
      expect(result.code).toBe(1);
    });

    test("opted in, still fails without a nitro.json", () => {
      const dir = modulePackage({ imports: NITROGEN_IMPORT, files: ["dist", "LICENSE"] });
      const { code, report } = audit(dir, "--require-compiled", ...OPT_IN);
      expect(report.findings.map((f) => [f.rule, f.path])).toEqual([["entry-missing", "nitrogen/generated/shared/javascript/*.cjs"]]);
      expect(code).toBe(1);
    });

    test("opted in, still fails when the nitro.json is on disk but not in the tarball", () => {
      const dir = modulePackage({ imports: NITROGEN_IMPORT, files: ["dist", "LICENSE"] }, { "nitro.json": "{}\n" });
      expect(audit(dir, ...OPT_IN).rules).toEqual(["entry-missing"]);
    });

    test("opted in, still fails for a target outside nitrogen/generated/, with a nitro.json", () => {
      for (const target of ["./generated/shared/javascript/*.cjs", "./nitrogen/other/*.cjs", "./lib/nitrogen/generated/*.cjs", "./nitrogen/generated/../../lib/*.cjs"]) {
        const dir = modulePackage({ imports: { "#nitro/*": target }, files: moduleFiles }, { "nitro.json": "{}\n" });
        const { code, rules } = audit(dir, ...OPT_IN);
        expect(rules).toEqual(["entry-missing"]);
        expect(code).toBe(1);
      }
    });

    test("opted in, still fails for an exports target under nitrogen/generated/, with a nitro.json", () => {
      const dir = modulePackage(
        { exports: { ".": "./dist/index.js", "./spec": "./nitrogen/generated/shared/javascript/Spec.cjs" }, files: moduleFiles },
        { "nitro.json": "{}\n" },
      );
      expect(audit(dir, ...OPT_IN).rules).toEqual(["entry-missing"]);
    });

    test("opted in, still fails for a package that ships nitrogen output but not the target", () => {
      const dir = modulePackage(
        { imports: NITROGEN_IMPORT, files: [...moduleFiles, "nitrogen/generated"] },
        { "nitro.json": "{}\n", "nitrogen/generated/apple/Module.swift": "// generated\n" },
      );
      expect(audit(dir, ...OPT_IN).rules).toEqual(["entry-missing"]);
    });

    test("a package that ships the target passes, with or without a nitro.json, with or without the opt-in", () => {
      const shipped = { "nitrogen/generated/shared/javascript/Spec.cjs": "module.exports = {};\n" };
      const withModule = modulePackage({ imports: NITROGEN_IMPORT, files: [...moduleFiles, "nitrogen/generated"] }, { "nitro.json": "{}\n", ...shipped });
      expect(audit(withModule).rules).toEqual([]);
      expect(audit(withModule, ...OPT_IN).rules).toEqual([]);
      const plain = modulePackage({ imports: NITROGEN_IMPORT, files: ["dist", "LICENSE", "nitrogen/generated"] }, shipped);
      expect(audit(plain).rules).toEqual([]);
      expect(audit(plain, ...OPT_IN).rules).toEqual([]);
    });

    test("a package that ships its nitrogen output fails once that folder is missing from its tarball", () => {
      // The same manifest as the package above, which never opts in: it passes only because its targets are shipped.
      const dir = modulePackage({ imports: NITROGEN_IMPORT, files: [...moduleFiles, "nitrogen/generated"] }, { "nitro.json": "{}\n" });
      const { code, report } = audit(dir, "--require-compiled");
      expect(report.files.map((f) => f.path).filter((path) => path.startsWith("nitrogen/"))).toEqual([]);
      expect(report.findings.map((f) => [f.rule, f.path])).toEqual([["entry-missing", "nitrogen/generated/shared/javascript/*.cjs"]]);
      expect(code).toBe(1);
    });
  });

  test("exports-typescript-source only with --require-compiled", () => {
    const dir = cleanPackage(
      { exports: { ".": "./src/index.ts" }, main: undefined, types: undefined, files: ["src", "LICENSE"] },
      { "src/index.ts": "export const a = 1;\n" },
    );
    expect(audit(dir).rules).not.toContain("exports-typescript-source");
    const strict = audit(dir, "--require-compiled");
    expect(strict.rules).toContain("exports-typescript-source");
    expect(strict.code).toBe(1);
  });

  test("bin-not-node only with --require-node-bin", () => {
    const dir = cleanPackage(
      { bin: { tool: "./dist/cli.js" } },
      { "dist/cli.js": "#!/usr/bin/env bun\nconsole.log(1)\n" },
    );
    expect(audit(dir).rules).not.toContain("bin-not-node");
    const strict = audit(dir, "--require-node-bin");
    expect(strict.rules).toContain("bin-not-node");
    expect(strict.code).toBe(1);

    const good = cleanPackage(
      { bin: "./dist/cli.js" },
      { "dist/cli.js": "#!/usr/bin/env node\nconsole.log(1)\n" },
    );
    expect(audit(good, "--require-node-bin").rules).not.toContain("bin-not-node");
  });

  test("manifest-npm-fix: a bin path with a leading ./ fails with the form npm would publish", () => {
    const dir = cleanPackage({ bin: { tool: "./dist/cli.js" } }, { "dist/cli.js": "#!/usr/bin/env node\n" });
    const result = audit(dir);
    expect(result.code).toBe(1);
    const finding = result.report.findings.find((f) => f.rule === "manifest-npm-fix");
    expect(finding?.message).toContain('bin.tool is "./dist/cli.js"');
    expect(finding?.message).toContain('rewrites it at publish to "dist/cli.js"');
  });

  test("manifest-npm-fix: the bin path in npm's form passes", () => {
    const dir = cleanPackage({ bin: { tool: "dist/cli.js" } }, { "dist/cli.js": "#!/usr/bin/env node\n" });
    const result = audit(dir, "--require-node-bin");
    expect(result.rules).toEqual([]);
    expect(result.code).toBe(0);
  });

  test("manifest-npm-fix: a repository URL in a form npm rewrites fails", () => {
    const dir = cleanPackage({ repository: { type: "git", url: "https://github.com/example/repo" } });
    const result = audit(dir);
    expect(result.code).toBe(1);
    const finding = result.report.findings.find((f) => f.rule === "manifest-npm-fix");
    expect(finding?.message).toContain('repository.url is "https://github.com/example/repo"');
    expect(finding?.message).toContain('"git+https://github.com/example/repo.git"');
  });

  test("license-missing and repository-missing", () => {
    const { code, rules } = audit(cleanPackage({ license: undefined, repository: undefined }));
    expect(rules).toContain("license-missing");
    expect(rules).toContain("repository-missing");
    expect(code).toBe(1);
  });

  test("license-file-missing", () => {
    const dir = makePackage(
      {
        name: "p2-nolicense",
        version: "1.0.0",
        license: "MIT",
        repository: "git+https://example.invalid/r.git",
        files: ["dist"],
        main: "./dist/index.js",
      },
      { "dist/index.js": "1\n" },
    );
    const { code, rules } = audit(dir);
    expect(rules).toContain("license-file-missing");
    expect(code).toBe(1);
  });

  test("dependency-not-exact, workspace and catalog protocols are separate findings", () => {
    const tarball = makeTarball({
      name: "p2-deps",
      version: "1.0.0",
      license: "MIT",
      repository: "git+https://example.invalid/r.git",
      dependencies: { a: "^1.0.0", b: "1.2.3", c: "workspace:*", d: "catalog:", e: "npm:real@1.0.0" },
      optionalDependencies: { f: "~2.0.0" },
    });
    const result = runCli(["audit", "--tarball", tarball, "--json"]);
    const report = JSON.parse(result.stdout).packages[0] as Report;
    const byRule = (rule: string) => report.findings.filter((f) => f.rule === rule).map((f) => f.message);
    expect(byRule("dependency-not-exact").join("\n")).toContain("dependencies.a");
    expect(byRule("dependency-not-exact").join("\n")).toContain("optionalDependencies.f");
    expect(byRule("dependency-not-exact").join("\n")).not.toContain("dependencies.b");
    expect(byRule("dependency-workspace-protocol").join("\n")).toContain("dependencies.c");
    expect(byRule("dependency-catalog-protocol").join("\n")).toContain("dependencies.d");
    expect(report.findings.some((f) => f.message.includes("dependencies.e"))).toBe(false);
    expect(result.code).toBe(1);
  });

  test("workspace and catalog protocols in the source manifest are reported even when packing rewrote them", () => {
    const main = makeWorkspace();
    const { report, code } = audit(main);
    expect((report.manifest.dependencies as Record<string, string>)["p2-ws-other"]).toBe("3.4.5");
    const messages = report.findings.map((f) => `${f.rule} ${f.message}`).join("\n");
    expect(messages).toContain("dependency-workspace-protocol dependencies.p2-ws-other");
    expect(messages).toContain("dependency-catalog-protocol dependencies.leftpad");
    expect(code).toBe(1);
  });

  test("denied-file for tests, fixtures, working notes, env, keystores, logs and source maps", () => {
    const dir = cleanPackage(
      { files: ["dist", "LICENSE", "notes", "debug.keystore", ".env", "app.log"] },
      {
        "dist/__tests__/a.test.js": "1\n",
        "dist/fixtures/x.json": "{}\n",
        "dist/index.js.map": "{}\n",
        [WORKING_NOTE]: "x\n",
        "debug.keystore": "k\n",
        ".env": "A=1\n",
        "app.log": "x\n",
      },
    );
    const { code, report } = audit(dir);
    const denied = report.findings.filter((f) => f.rule === "denied-file").map((f) => f.path);
    expect(denied).toEqual(
      expect.arrayContaining([
        "dist/__tests__/a.test.js",
        "dist/fixtures/x.json",
        "dist/index.js.map",
        WORKING_NOTE,
        "debug.keystore",
        ".env",
        "app.log",
      ]),
    );
    expect(code).toBe(1);
  });

  test("source map policy and deny list are configurable", () => {
    const dir = cleanPackage({}, { "dist/index.js.map": "{}\n" });
    expect(audit(dir).rules).toContain("denied-file");
    expect(audit(dir, "--source-maps", "allow").rules).not.toContain("denied-file");
    const config = join(scratch("cfg"), "deny.json");
    writeFileSync(config, JSON.stringify({ deny: [{ pattern: "dist/index.d.ts", reason: "no types" }] }));
    const custom = audit(dir, "--source-maps", "allow", "--deny-config", config);
    expect(custom.report.findings.find((f) => f.rule === "denied-file")?.path).toBe("dist/index.d.ts");
  });

  test("tarball-too-large", () => {
    const dir = cleanPackage();
    expect(audit(dir, "--max-size", "10mb").rules).not.toContain("tarball-too-large");
    const small = audit(dir, "--max-size", "10");
    expect(small.rules).toContain("tarball-too-large");
    expect(small.code).toBe(1);
  });

  test("findings are all collected, not only the first", () => {
    const { rules } = audit(cleanPackage({ private: true, license: undefined, main: "./x.js" }));
    expect(rules).toEqual(expect.arrayContaining(["private-package", "license-missing", "entry-missing"]));
  });

});

describe("audit: snapshot", () => {
  test("writes a snapshot, passes when unchanged, fails with the added path when the list changes", () => {
    const dir = cleanPackage();
    const snapDir = scratch("snap");
    const first = audit(dir, "--snapshot-dir", snapDir);
    expect(first.rules).toContain("snapshot-missing");
    expect(first.code).toBe(1);

    const update = audit(dir, "--snapshot-dir", snapDir, "--update-snapshot");
    expect(update.code).toBe(0);
    const snapFile = join(snapDir, `${update.report.name}.files`);
    expect(existsSync(snapFile)).toBe(true);
    expect(readFileSync(snapFile, "utf8")).toContain("dist/index.js");

    expect(audit(dir, "--snapshot-dir", snapDir).code).toBe(0);

    writeFileSync(join(dir, "dist", "extra.js"), "1\n");
    const changed = audit(dir, "--snapshot-dir", snapDir);
    expect(changed.code).toBe(1);
    const finding = changed.report.findings.find((f) => f.rule === "snapshot-changed");
    expect(finding?.path).toBe("dist/extra.js");
    expect(finding?.message).toContain("added");
  });
});

describe("audit: usage", () => {
  test("a missing directory is a usage error with exit 2", () => {
    const result = runCli(["audit", join(scratch("none"), "nope"), "--json"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("nope");
  });

  test("an unknown flag is a usage error with exit 2", () => {
    const result = runCli(["audit", cleanPackage(), "--frobnicate"]);
    expect(result.code).toBe(2);
  });

  test("the package list can come from a data file", () => {
    const a = cleanPackage();
    const b = cleanPackage({ private: true });
    const list = join(scratch("list"), "packages.json");
    writeFileSync(list, JSON.stringify({ packages: [a, b] }));
    const result = runCli(["audit", "--list", list, "--staging", scratch("staging"), "--json"]);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.packages.length).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(result.code).toBe(1);
  });
});
