import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

export class UsageError extends Error {}

/** Packs a package directory with `bun pm pack` into the staging directory. Returns the tarball path. */
export function packDirectory(dir: string, staging: string): string {
  const pkgDir = resolve(dir);
  if (!existsSync(join(pkgDir, "package.json"))) {
    throw new UsageError(`${dir}: no package.json found`);
  }
  mkdirSync(staging, { recursive: true });
  const proc = Bun.spawnSync(
    [process.execPath, "pm", "pack", "--destination", staging, "--ignore-scripts", "--quiet"],
    { cwd: pkgDir, stdout: "pipe", stderr: "pipe" },
  );
  if (proc.exitCode !== 0) {
    throw new Error(`bun pm pack failed in ${dir}:\n${proc.stderr.toString()}${proc.stdout.toString()}`);
  }
  const lines = proc.stdout.toString().trim().split("\n");
  const tarball = lines[lines.length - 1]!.trim();
  if (!tarball.endsWith(".tgz") || !existsSync(tarball)) {
    throw new Error(`bun pm pack in ${dir} did not report a tarball path (got "${tarball}")`);
  }
  return tarball;
}

/** sha512 integrity string in the npm `dist.integrity` format. */
export function integrityOf(path: string): string {
  return `sha512-${createHash("sha512").update(readFileSync(path)).digest("base64")}`;
}

export function fileSize(path: string): number {
  return statSync(path).size;
}

export function defaultStaging(label: string): string {
  return mkdtempSync(join(tmpdir(), `${label}-`));
}

/**
 * Resolves the package directories to work on: positional arguments plus the
 * entries of a JSON list file `{ "packages": ["dir", ...] }`, whose relative
 * paths are resolved against the list file's directory.
 */
export function resolvePackageDirs(positional: string[], listFile?: string): string[] {
  const dirs = positional.map((d) => resolve(d));
  if (listFile) {
    if (!existsSync(listFile)) throw new UsageError(`${listFile}: list file not found`);
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(listFile, "utf8"));
    } catch (error) {
      throw new UsageError(`${listFile}: not valid JSON (${(error as Error).message})`);
    }
    const packages = (parsed as { packages?: unknown }).packages;
    if (!Array.isArray(packages) || packages.some((p) => typeof p !== "string")) {
      throw new UsageError(`${listFile}: expected { "packages": ["dir", ...] }`);
    }
    const base = resolve(listFile, "..");
    for (const p of packages as string[]) dirs.push(isAbsolute(p) ? p : resolve(base, p));
  }
  if (dirs.length === 0) throw new UsageError("no package directory given (positional or --list)");
  for (const d of dirs) {
    if (!existsSync(join(d, "package.json"))) throw new UsageError(`${d}: no package.json found`);
  }
  return dirs;
}
