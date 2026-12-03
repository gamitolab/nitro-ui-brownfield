// Runs npm's own manifest fixer on a scratch copy of a manifest and reports what it would change.
//
// `npm publish` from a directory calls `PackageJson.fix` on the manifest (npm lib/commands/publish.js, #getManifest)
// before sending it to the registry, and only warns about what it rewrote: "npm auto-corrected some errors in your
// package.json when publishing". `npm pkg fix` runs the same `fixSteps` (@npmcli/package-json lib/index.js,
// PackageJson.fixSteps) and writes the result, without touching the network. Any difference between the manifest and
// its fixed copy is a field npm would publish in a form we did not write.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Finding } from "./audit.ts";
import { cleanNpmEnv } from "./publish.ts";

export const NPM_FIX_RULE = "manifest-npm-fix";

/** Flattens a JSON value into `field.sub[0]` paths with their JSON-encoded leaf values. */
function leaves(value: unknown, at: string, out: Map<string, string>) {
  if (Array.isArray(value)) {
    if (value.length === 0) out.set(at, "[]");
    value.forEach((v, i) => leaves(v, `${at}[${i}]`, out));
  } else if (value && typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length === 0 && at) out.set(at, "{}");
    for (const k of keys) leaves((value as Record<string, unknown>)[k], at ? `${at}.${k}` : k, out);
  } else {
    out.set(at, JSON.stringify(value));
  }
}

/** Every path whose value differs between the two manifests; a missing side is `(absent)`. */
export function manifestDifferences(before: unknown, after: unknown): { path: string; before: string; after: string }[] {
  const a = new Map<string, string>();
  const b = new Map<string, string>();
  leaves(before, "", a);
  leaves(after, "", b);
  const paths = [...new Set([...a.keys(), ...b.keys()])].sort();
  return paths
    .filter((p) => a.get(p) !== b.get(p))
    .map((p) => ({ path: p, before: a.get(p) ?? "(absent)", after: b.get(p) ?? "(absent)" }));
}

/**
 * Writes the manifest to a scratch directory, runs `npm pkg fix --offline` there with every inherited npm setting
 * removed, and returns one error finding per changed field. A missing npm or a failing run is an error finding too:
 * the rule fails closed.
 */
export function npmFixFindings(manifest: Record<string, unknown>): Finding[] {
  const dir = mkdtempSync(join(tmpdir(), "npm-fix-"));
  try {
    const file = join(dir, "package.json");
    writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
    const userconfig = join(dir, "user.npmrc");
    const globalconfig = join(dir, "global.npmrc");
    writeFileSync(userconfig, "");
    writeFileSync(globalconfig, "");
    const env = { ...cleanNpmEnv(userconfig), npm_config_globalconfig: globalconfig, npm_config_offline: "true" };
    let proc: ReturnType<typeof Bun.spawnSync>;
    try {
      proc = Bun.spawnSync(["npm", "pkg", "fix", "--offline", "--ignore-scripts"], { cwd: dir, env, stdout: "pipe", stderr: "pipe" });
    } catch (error) {
      return [{ rule: NPM_FIX_RULE, severity: "error", message: `could not run npm pkg fix: ${(error as Error).message}` }];
    }
    if (proc.exitCode !== 0) {
      const output = `${proc.stderr?.toString() ?? ""}${proc.stdout?.toString() ?? ""}`.trim();
      return [{ rule: NPM_FIX_RULE, severity: "error", message: `npm pkg fix exited ${proc.exitCode}: ${output}` }];
    }
    const fixed = JSON.parse(readFileSync(file, "utf8"));
    return manifestDifferences(manifest, fixed).map((d) => ({
      rule: NPM_FIX_RULE,
      severity: "error" as const,
      message: `${d.path} is ${d.before}; npm rewrites it at publish to ${d.after} (write it in that form)`,
    }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
