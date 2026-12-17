import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { npmFixFindings } from "./npmfix.ts";
import { fileSize, integrityOf } from "./pack.ts";
import { readTarball, type TarEntry } from "./tar.ts";

export type Severity = "error" | "warning";
export type Finding = { rule: string; severity: Severity; message: string; path?: string };

export type DenyRule = { pattern: string; reason: string };
export type DenyConfig = {
  deny?: DenyRule[];
  allow?: string[];
  replaceDefaults?: boolean;
  sourceMaps?: "deny" | "allow";
};

export type AuditOptions = {
  requireCompiled: boolean;
  requireNodeBin: boolean;
  maxSizeBytes: number;
  sourceMaps: "deny" | "allow";
  denyConfig?: DenyConfig;
  snapshotDir?: string;
  updateSnapshot: boolean;
  /**
   * Names of the packages whose `imports` targets under `nitrogen/generated/` may be absent from the tarball, because
   * nitrogen writes that folder in the app. Any other package gets `entry-missing` for such a target.
   */
  allowNitrogenImports?: string[];
  /** Source manifest, when the tarball was packed from a directory. */
  sourceManifest?: Record<string, unknown>;
};

export type AuditReport = {
  name: string;
  version: string;
  ok: boolean;
  tarball: { path: string; size: number; unpackedSize: number; integrity: string; fileCount: number };
  files: { path: string; size: number }[];
  manifest: Record<string, unknown>;
  findings: Finding[];
};

export const DEFAULT_DENY: DenyRule[] = [
  { pattern: "**/__tests__/**", reason: "test directory" },
  { pattern: "**/*.test.*", reason: "test file" },
  { pattern: "**/*.spec.*", reason: "test file" },
  { pattern: "test/**", reason: "test directory" },
  { pattern: "tests/**", reason: "test directory" },
  { pattern: "**/__mocks__/**", reason: "test mocks" },
  { pattern: "**/fixtures/**", reason: "test fixtures" },
  { pattern: "**/__fixtures__/**", reason: "test fixtures" },
  { pattern: "**/notes/**", reason: "working notes" },
  { pattern: "notes/**", reason: "working notes" },
  { pattern: "**/drafts/**", reason: "working notes" },
  { pattern: "drafts/**", reason: "working notes" },
  { pattern: "**/.env", reason: "environment file" },
  { pattern: "**/.env.*", reason: "environment file" },
  { pattern: "**/*.keystore", reason: "keystore" },
  { pattern: "**/*.jks", reason: "keystore" },
  { pattern: "**/*.p12", reason: "keystore" },
  { pattern: "**/*.pfx", reason: "keystore" },
  { pattern: "**/*.pem", reason: "key material" },
  { pattern: "**/*.key", reason: "key material" },
  { pattern: "**/*.mobileprovision", reason: "provisioning profile" },
  { pattern: "**/*.log", reason: "log file" },
  { pattern: "**/.DS_Store", reason: "OS metadata" },
  { pattern: "**/._*", reason: "macOS AppleDouble metadata" },
  { pattern: "**/node_modules/**", reason: "bundled node_modules" },
  { pattern: "**/.gradle/**", reason: "Gradle cache" },
  { pattern: "**/xcuserdata/**", reason: "Xcode user data" },
  { pattern: "**/DerivedData/**", reason: "Xcode build output" },
];
const SOURCE_MAP_RULE: DenyRule = { pattern: "**/*.map", reason: "source map (policy: deny)" };

const LICENSE_FILE = /^(LICEN[CS]E)(\.(md|txt))?$/i;
const EXACT_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
const TS_SOURCE = /\.(ts|tsx|mts|cts)$/;
const DTS = /\.d\.(ts|mts|cts)$/;
const NODE_SHEBANG = /^#!\s*(\/usr\/bin\/env\s+(-S\s+)?node(\s|$)|\S*\/node(\s|$))/;

function normalizeTarget(target: string): string {
  return target.replace(/^\.\//, "").replace(/^\//, "");
}

/** Collects every string target in an `exports` or `imports` value, with the key path that led there. */
function collectTargets(value: unknown, at: string, out: { at: string; target: string }[]) {
  if (typeof value === "string") out.push({ at, target: value });
  else if (Array.isArray(value)) value.forEach((v, i) => collectTargets(v, `${at}[${i}]`, out));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) collectTargets(v, `${at}["${k}"]`, out);
  }
}

function targetExists(target: string, paths: Set<string>): boolean {
  const t = normalizeTarget(target);
  if (!t.includes("*")) return paths.has(t);
  const escape = (part: string) => part.replace(/[.+?^$()|[\]{}\\]/g, "\\$&");
  const pattern = new RegExp(`^${t.split("*").map(escape).join(".+")}$`);
  for (const p of paths) if (pattern.test(p)) return true;
  return false;
}

const NITROGEN_OUTPUT = "nitrogen/generated/";

/**
 * True when `target` is nitrogen output that the app writes and the package does not ship: the target is under
 * `nitrogen/generated/` (no `..` segment), the tarball has a `nitro.json` at its root (the package is a Nitro module,
 * so `nitro-ui prepare` runs nitrogen on it in the app), and the tarball holds no file under `nitrogen/generated/`.
 * A package that ships any nitrogen output is held to its targets like every other package. The caller asks this
 * only for a package it opted in (`allowNitrogenImports`): a package that ships its nitrogen output never opts in, so
 * losing that folder from its tarball is a finding.
 */
function writtenByNitrogenInTheApp(target: string, paths: Set<string>): boolean {
  const t = normalizeTarget(target);
  if (!t.startsWith(NITROGEN_OUTPUT) || t.split("/").includes("..")) return false;
  if (!paths.has("nitro.json")) return false;
  for (const p of paths) if (p.startsWith(NITROGEN_OUTPUT)) return false;
  return true;
}

function binEntries(bin: unknown, name: string): { cmd: string; target: string }[] {
  if (typeof bin === "string") return [{ cmd: name.replace(/^@[^/]+\//, ""), target: bin }];
  if (bin && typeof bin === "object") {
    return Object.entries(bin as Record<string, unknown>)
      .filter(([, v]) => typeof v === "string")
      .map(([cmd, target]) => ({ cmd, target: target as string }));
  }
  return [];
}

function checkDependencies(manifest: Record<string, unknown>, origin: string, findings: Finding[]) {
  for (const field of ["dependencies", "optionalDependencies"]) {
    const deps = manifest[field];
    if (!deps || typeof deps !== "object") continue;
    for (const [dep, range] of Object.entries(deps as Record<string, string>)) {
      const where = `${field}.${dep} = "${range}"${origin}`;
      if (range.startsWith("workspace:")) {
        findings.push({ rule: "dependency-workspace-protocol", severity: "error", message: `${where} uses the workspace: protocol` });
      } else if (range.startsWith("catalog:")) {
        findings.push({ rule: "dependency-catalog-protocol", severity: "error", message: `${where} uses the catalog: protocol` });
      } else {
        const aliased = range.startsWith("npm:") ? range.slice(range.lastIndexOf("@") + 1) : range;
        if (!EXACT_VERSION.test(aliased)) {
          findings.push({ rule: "dependency-not-exact", severity: "error", message: `${where} is not an exact version` });
        }
      }
    }
  }
}

function snapshotFileName(name: string): string {
  return `${name.replace(/^@/, "").replace(/\//g, "__")}.files`;
}

function renderSnapshot(name: string, paths: string[]): string {
  return [
    `# Expected tarball file list for ${name}.`,
    "# One path per line, sorted. Regenerate with: audit --snapshot-dir <dir> --update-snapshot",
    ...paths,
    "",
  ].join("\n");
}

function readSnapshot(file: string): string[] {
  return readFileSync(file, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
}

/** Audits one tarball. Collects every finding; never stops at the first. */
export function auditTarball(tarballPath: string, options: AuditOptions): AuditReport {
  const entries: TarEntry[] = readTarball(tarballPath);
  const files = entries.map((e) => ({ path: e.path, size: e.size })).sort((a, b) => a.path.localeCompare(b.path));
  const paths = new Set(files.map((f) => f.path));
  const findings: Finding[] = [];

  const manifestEntry = entries.find((e) => e.path === "package.json");
  let manifest: Record<string, unknown> = {};
  if (!manifestEntry) {
    findings.push({ rule: "manifest-missing", severity: "error", message: "package.json is not in the tarball" });
  } else {
    manifest = JSON.parse(new TextDecoder().decode(manifestEntry.data));
  }
  const name = String(manifest.name ?? "(unnamed)");
  const version = String(manifest.version ?? "(no version)");

  if (manifest.private === true) {
    findings.push({ rule: "private-package", severity: "error", message: "manifest has private: true; npm refuses to publish it" });
  }

  const entryTargets: { at: string; target: string }[] = [];
  collectTargets(manifest.exports, "exports", entryTargets);
  for (const field of ["main", "module", "types", "typings"]) {
    if (typeof manifest[field] === "string") entryTargets.push({ at: field, target: manifest[field] as string });
  }
  const importTargets: { at: string; target: string }[] = [];
  const optedIn = (options.allowNitrogenImports ?? []).includes(name);
  collectTargets(manifest.imports, "imports", importTargets);
  for (const { at, target } of [...entryTargets, ...importTargets]) {
    if (!target.startsWith("./") && at.startsWith("imports")) continue;
    if (!targetExists(target, paths)) {
      if (optedIn && at.startsWith("imports") && writtenByNitrogenInTheApp(target, paths)) continue;
      findings.push({ rule: "entry-missing", severity: "error", message: `${at} points at ${target}, which is not in the tarball`, path: normalizeTarget(target) });
    }
  }
  if (options.requireCompiled) {
    for (const { at, target } of entryTargets) {
      if (at === "types" || at === "typings" || at.includes('["types"]')) continue;
      if (TS_SOURCE.test(target) && !DTS.test(target)) {
        findings.push({ rule: "exports-typescript-source", severity: "error", message: `${at} points at TypeScript source ${target}`, path: normalizeTarget(target) });
      }
    }
  }

  for (const { cmd, target } of binEntries(manifest.bin, name)) {
    const path = normalizeTarget(target);
    const entry = entries.find((e) => e.path === path);
    if (!entry) {
      findings.push({ rule: "entry-missing", severity: "error", message: `bin.${cmd} points at ${target}, which is not in the tarball`, path });
      continue;
    }
    if (options.requireNodeBin) {
      const firstLine = new TextDecoder().decode(entry.data.subarray(0, 200)).split("\n")[0] ?? "";
      if (!NODE_SHEBANG.test(firstLine)) {
        findings.push({ rule: "bin-not-node", severity: "error", message: `bin.${cmd} (${target}) starts with "${firstLine}", not a Node shebang`, path });
      }
    }
  }

  if (!manifest.license) findings.push({ rule: "license-missing", severity: "error", message: "manifest has no license field" });
  if (!manifest.repository) findings.push({ rule: "repository-missing", severity: "error", message: "manifest has no repository field" });
  if (![...paths].some((p) => LICENSE_FILE.test(p))) {
    findings.push({ rule: "license-file-missing", severity: "error", message: "no LICENSE file at the package root of the tarball" });
  }

  // npm rewrites some fields at publish and only warns; a published version cannot be replaced, so fail here.
  if (manifestEntry) findings.push(...npmFixFindings(manifest));

  checkDependencies(manifest, "", findings);
  if (options.sourceManifest) {
    const source = options.sourceManifest;
    for (const field of ["dependencies", "optionalDependencies"]) {
      const deps = (source[field] ?? {}) as Record<string, string>;
      const packedDeps = (manifest[field] ?? {}) as Record<string, string>;
      for (const [dep, range] of Object.entries(deps)) {
        const protocol = range.startsWith("workspace:") ? "workspace" : range.startsWith("catalog:") ? "catalog" : null;
        if (!protocol || packedDeps[dep] === range) continue;
        findings.push({
          rule: `dependency-${protocol}-protocol`,
          severity: "error",
          message: `${field}.${dep} = "${range}" in the source manifest uses the ${protocol}: protocol; the packer wrote "${packedDeps[dep] ?? "(nothing)"}"`,
        });
      }
    }
  }

  const config = options.denyConfig ?? {};
  const deny = [...(config.replaceDefaults ? [] : DEFAULT_DENY), ...(config.deny ?? [])];
  const sourceMaps = config.sourceMaps ?? options.sourceMaps;
  if (sourceMaps === "deny") deny.push(SOURCE_MAP_RULE);
  const allow = (config.allow ?? []).map((p) => new Bun.Glob(p));
  const denyGlobs = deny.map((d) => ({ ...d, glob: new Bun.Glob(d.pattern) }));
  for (const file of files) {
    if (allow.some((g) => g.match(file.path))) continue;
    const hit = denyGlobs.find((d) => d.glob.match(file.path));
    if (hit) {
      findings.push({ rule: "denied-file", severity: "error", message: `${file.path} matches ${hit.pattern} (${hit.reason})`, path: file.path });
    }
  }

  const size = fileSize(tarballPath);
  if (size > options.maxSizeBytes) {
    findings.push({ rule: "tarball-too-large", severity: "error", message: `tarball is ${size} bytes, limit is ${options.maxSizeBytes}` });
  }

  if (options.snapshotDir) {
    const file = join(options.snapshotDir, snapshotFileName(name));
    const current = files.map((f) => f.path);
    if (options.updateSnapshot) {
      mkdirSync(options.snapshotDir, { recursive: true });
      writeFileSync(file, renderSnapshot(name, current));
    } else if (!existsSync(file)) {
      findings.push({ rule: "snapshot-missing", severity: "error", message: `no snapshot at ${file}; review the file list and rerun with --update-snapshot` });
    } else {
      const expected = new Set(readSnapshot(file));
      const actual = new Set(current);
      for (const p of current) if (!expected.has(p)) findings.push({ rule: "snapshot-changed", severity: "error", message: `added: ${p}`, path: p });
      for (const p of expected) if (!actual.has(p)) findings.push({ rule: "snapshot-changed", severity: "error", message: `removed: ${p}`, path: p });
    }
  }

  const pick = (k: string) => (k in manifest ? manifest[k] : null);
  return {
    name,
    version,
    ok: !findings.some((f) => f.severity === "error"),
    tarball: {
      path: tarballPath,
      size,
      unpackedSize: files.reduce((n, f) => n + f.size, 0),
      integrity: integrityOf(tarballPath),
      fileCount: files.length,
    },
    files,
    manifest: Object.fromEntries(
      ["name", "version", "private", "type", "exports", "imports", "main", "module", "types", "bin", "files", "repository", "license", "dependencies", "optionalDependencies", "peerDependencies", "publishConfig"].map((k) => [k, pick(k)]),
    ),
    findings,
  };
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${(n / 1024 / 1024).toFixed(2)} MiB`;
}

/** Human-readable report: file table, manifest fields, findings and verdict. */
export function formatReport(report: AuditReport): string {
  const lines: string[] = [];
  lines.push(`== ${report.name}@${report.version}`);
  lines.push(`tarball   ${report.tarball.path}`);
  lines.push(`size      ${formatBytes(report.tarball.size)} packed, ${formatBytes(report.tarball.unpackedSize)} unpacked, ${report.tarball.fileCount} files`);
  lines.push(`integrity ${report.tarball.integrity}`);
  lines.push("");
  lines.push("files:");
  const width = Math.max(...report.files.map((f) => String(f.size).length), 4);
  for (const f of report.files) lines.push(`  ${String(f.size).padStart(width)}  ${f.path}`);
  lines.push("");
  lines.push("manifest:");
  for (const [k, v] of Object.entries(report.manifest)) {
    if (v === null) lines.push(`  ${k}: (not set)`);
    else lines.push(`  ${k}: ${JSON.stringify(v)}`);
  }
  lines.push("");
  if (report.findings.length === 0) {
    lines.push("findings: none");
  } else {
    lines.push("findings:");
    const ruleWidth = Math.max(...report.findings.map((f) => f.rule.length));
    for (const f of report.findings) lines.push(`  ${f.severity.padEnd(7)} ${f.rule.padEnd(ruleWidth)}  ${f.message}`);
  }
  const errors = report.findings.filter((f) => f.severity === "error").length;
  lines.push(report.ok ? "PASS" : `FAIL: ${errors} error finding(s)`);
  return lines.join("\n");
}
