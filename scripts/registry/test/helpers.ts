import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const CLI = join(import.meta.dir, "..", "src", "cli.ts");

/** One scratch root per test run, outside the repository. Never deleted by the tests. */
export const scratchRoot: string =
  process.env.P2_SCRATCH ?? mkdtempSync(join(tmpdir(), "p2-registry-tests-"));
mkdirSync(scratchRoot, { recursive: true });

export function scratch(label: string): string {
  return mkdtempSync(join(scratchRoot, `${label}-`));
}

export type FixtureFiles = Record<string, string>;

/** Writes a package directory with the given manifest and files. */
export function makePackage(
  manifest: Record<string, unknown>,
  files: FixtureFiles = {},
  label = "pkg",
): string {
  const dir = scratch(label);
  writeFileSync(join(dir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  for (const [path, content] of Object.entries(files)) {
    const full = join(dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

/** A manifest and file set that passes every audit rule. */
export function cleanPackage(overrides: Record<string, unknown> = {}, extra: FixtureFiles = {}) {
  return makePackage(
    {
      name: `p2-fixture-${Math.random().toString(36).slice(2, 8)}`,
      version: "1.0.0",
      license: "MIT",
      repository: { type: "git", url: "git+https://example.invalid/repo.git" },
      type: "module",
      files: ["dist", "LICENSE"],
      exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" } },
      main: "./dist/index.js",
      types: "./dist/index.d.ts",
      dependencies: { leftpad: "1.2.3" },
      ...overrides,
    },
    {
      LICENSE: "MIT License\n",
      "dist/index.js": "export const a = 1;\n",
      "dist/index.d.ts": "export declare const a: number;\n",
      ...extra,
    },
  );
}

export type RunResult = { code: number; stdout: string; stderr: string };

/** Runs the rig CLI with Bun and returns exit code and output. */
export function runCli(args: string[], env: Record<string, string> = {}): RunResult {
  const proc = Bun.spawnSync([process.execPath, CLI, ...args], {
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    code: proc.exitCode ?? -1,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
  };
}

/** Finds a free TCP port on 127.0.0.1. */
export function freePort(): number {
  const server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data() {} },
  });
  const port = server.port;
  server.stop(true);
  return port;
}

/** True when something listens on 127.0.0.1:port, checked with lsof. */
export function isListening(port: number): boolean {
  const proc = Bun.spawnSync(["lsof", "-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], {
    stdout: "pipe",
    stderr: "pipe",
  });
  return proc.stdout.toString().trim().length > 0;
}

/** Builds a tarball by hand (system tar), for manifests the packer would refuse or rewrite. */
export function makeTarball(manifest: Record<string, unknown>, files: FixtureFiles = { LICENSE: "MIT\n" }): string {
  const root = scratch("tarball");
  const pkg = join(root, "package");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, "package.json"), JSON.stringify(manifest, null, 2));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(pkg, path)), { recursive: true });
    writeFileSync(join(pkg, path), content);
  }
  const out = join(root, "out.tgz");
  const proc = Bun.spawnSync(["tar", "-czf", out, "-C", root, "package"], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) throw new Error(proc.stderr.toString());
  return out;
}

/** A Bun workspace whose member uses workspace: and catalog: dependencies. Returns the member directory. */
export function makeWorkspace(): string {
  const root = scratch("workspace");
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ name: "p2-ws-root", private: true, workspaces: ["packages/*"], catalog: { leftpad: "1.2.3" } }),
  );
  mkdirSync(join(root, "packages", "other"), { recursive: true });
  writeFileSync(join(root, "packages", "other", "package.json"), JSON.stringify({ name: "p2-ws-other", version: "3.4.5" }));
  const main = join(root, "packages", "main");
  mkdirSync(main, { recursive: true });
  writeFileSync(
    join(main, "package.json"),
    JSON.stringify({
      name: "p2-ws-main",
      version: "1.0.0",
      license: "MIT",
      repository: "git+https://example.invalid/r.git",
      dependencies: { "p2-ws-other": "workspace:*", leftpad: "catalog:" },
    }),
  );
  writeFileSync(join(main, "LICENSE"), "MIT\n");
  return main;
}
