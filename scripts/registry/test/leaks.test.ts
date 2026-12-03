import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runCli, scratch } from "./helpers.ts";
// The zip writer and fake binaries of the CLI's own leak tests: one helper for both suites.
import { binary, homePath, zip } from "../../../packages/nitro-ui-brownfield-cli/test/package-leak/zip.ts";

function tree(label: string, files: Record<string, Buffer | string>): string {
  const root = scratch(label);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

/** Runs `leaks` with ARTIFACT_LEAK_FORBID cleared unless the test sets it. */
function leaks(args: string[], env: Record<string, string> = {}) {
  return runCli(["leaks", ...args], { ARTIFACT_LEAK_FORBID: "", ...env });
}

type Json = { ok: boolean; files: number; entries: number; findings: { file: string; offset: number; rule: string; match: string; text: string }[] };

const MAVEN = "maven/dev/example/shop-react/1.0.0";

describe("leaks: native artifacts", () => {
  test("a clean Maven layout, XCFramework and symbols directory: exit 0 and a one-line summary", () => {
    const root = tree("leaks-clean", {
      [`${MAVEN}/shop-react-1.0.0.aar`]: zip({ "jni/arm64-v8a/libA.so": binary("./src/a.c"), "classes.jar": zip({ "a/A.class": "class" }) }),
      [`${MAVEN}/shop-react-1.0.0.pom`]: "<project/>",
      "Shop.xcframework/ios-arm64/Shop.framework/Shop": binary("Shop.swift", "macho"),
      "symbols/android/arm64-v8a/libA.so": binary("./src/a.c"),
    });
    const result = leaks([join(root, "maven"), join(root, "Shop.xcframework"), join(root, "symbols"), "--forbid", "my-repo-folder"]);
    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/^no build-machine path in 4 files and 3 archive entries \(\d+ bytes\)\n$/);
  }, 30_000);

  test("a leaking .so inside an AAR inside a Maven layout: exit 1 with file, offset and the matched text", () => {
    const leak = `${homePath("Users", "repo")}/packages/net/third-party/lws.c`;
    const so = binary(leak);
    const root = tree("leaks-aar", { [`${MAVEN}/shop-react-1.0.0.aar`]: zip({ "jni/arm64-v8a/libA.so": so, "classes.jar": zip({ "a/A.class": "class" }) }) });
    const result = leaks([join(root, "maven")]);
    expect(result.code).toBe(1);
    const offset = so.indexOf(Buffer.from(leak)).toString(16);
    expect(result.stdout).toContain(`${MAVEN}/shop-react-1.0.0.aar!/jni/arm64-v8a/libA.so: 1 finding\n  0x${offset} home-directory ${leak}`);
    const json = JSON.parse(leaks([join(root, "maven"), "--json"]).stdout) as Json;
    expect(json.ok).toBe(false);
    expect(json.findings).toEqual([
      { file: `${MAVEN}/shop-react-1.0.0.aar!/jni/arm64-v8a/libA.so`, offset: so.indexOf(Buffer.from(leak)), rule: "home-directory", match: homePath("Users"), text: leak },
    ]);
  }, 30_000);

  test("a leaking text file inside an XCFramework zip", () => {
    const interfacePath = "Shop.xcframework/ios-arm64/Shop.framework/Modules/Shop.swiftmodule/arm64-apple-ios.swiftinterface";
    const root = tree("leaks-xcframework", { "Shop.xcframework.zip": zip({ [interfacePath]: `// swift-module-flags: -module-cache-path ${homePath("home", "cache")}\n` }) });
    const result = leaks([join(root, "Shop.xcframework.zip")]);
    expect(result.code).toBe(1);
    expect(result.stdout).toContain(`Shop.xcframework.zip!/${interfacePath}: 1 finding`);
  }, 30_000);

  test("extra substrings from --forbid and from ARTIFACT_LEAK_FORBID", () => {
    const root = tree("leaks-forbid", { "symbols/android/arm64-v8a/libA.so": binary("./My-Repo-Folder/src/a.c by someone") });
    expect(leaks([join(root, "symbols")]).code).toBe(0);
    const flagged = JSON.parse(leaks([join(root, "symbols"), "--json", "--forbid", "my-repo-folder"]).stdout) as Json;
    expect(flagged.findings.map((f) => [f.rule, f.match])).toEqual([["forbidden", "My-Repo-Folder"]]);
    const fromEnv = JSON.parse(leaks([join(root, "symbols"), "--json"], { ARTIFACT_LEAK_FORBID: "someone,other" }).stdout) as Json;
    expect(fromEnv.findings.map((f) => f.match)).toEqual(["someone"]);
  }, 30_000);

  test("usage errors exit 2: no input, a missing input", () => {
    expect(leaks([]).code).toBe(2);
    const missing = leaks([join(scratch("leaks-missing"), "nothing.aar")]);
    expect(missing.code).toBe(2);
    expect(missing.stderr).toContain("nothing.aar does not exist");
  }, 30_000);
});
