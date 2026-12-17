#!/usr/bin/env bun
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { auditTarball, formatReport, type AuditReport, type DenyConfig } from "./audit.ts";
import { assertLocalRegistry, LocalRegistryError } from "./guard.ts";
// The scanner lives in the CLI package, which runs it as the last step of \`nuib package\`; one implementation for both.
import {
  forbiddenFromEnvironment,
  formatLeakReport,
  LEAK_FORBID_ENV,
  scanForLeaks,
} from "../../../packages/nitro-ui-brownfield-cli/src/platform/leaks.ts";
import { defaultStaging, packDirectory, resolvePackageDirs, UsageError } from "./pack.ts";
import { LocalSetError } from "./localset.ts";
import { publishLocal } from "./publish.ts";
import {
  DEFAULT_PORT,
  defaultHome,
  loadLocalSet,
  ping,
  RegistryError,
  registryUrl,
  startRegistry,
  stopRegistry,
} from "./registry.ts";

const USAGE = `Usage: bun scripts/registry/src/cli.ts <command> [options]

Commands:
  start          Start Verdaccio on 127.0.0.1
                   --port <n>          default ${DEFAULT_PORT}
                   --home <dir>        config, storage, pid and log; default $TMPDIR/local-registry-<port>
                   --offline           no uplink: packages not published locally are not found
                   --local <name>      keep this name local, never asked of the uplink (repeatable);
                                       a prefix pattern works: @scope/*, @scope/ui-*, my-prefix-*
                   --list <file>       keep the names of the packages in this list file local
                 With the proxy on (no --offline), at least one --local or --list is required.
                   --node <path>       Node binary for Verdaccio (Node 24 or newer)
  status         Exit 0 when the registry answers /-/ping   (--port, --home)
  stop           Stop the registry started from --home and wait until the port is free
  publish-local  Pack each package and publish the tarball to the local registry
                   --registry <url>    required; must be on 127.0.0.1, localhost or [::1]
                   --home <dir>        home used at start; default: the home recorded for that port
                                       a proxying registry only accepts names in its local set
                   --list <file>       JSON { "packages": ["dir", ...] }, relative to the file
                   --staging <dir>     where tarballs are packed; default a new temp dir
                   --tag <tag>         dist-tag, default latest
                   --force-unpublish-local  replace a version whose tarball differs
  audit          Pack each package and audit the tarball (runs npm pkg fix offline on a copy of
                 the manifest; npm must be on the PATH)
                   --list <file>, --staging <dir>, --tarball <file>
                   --json, --require-compiled, --require-node-bin
                   --allow-nitrogen-imports <name>  for the package with this name, accept imports targets
                                       under nitrogen/generated/ that are not in the tarball, when it has a
                                       nitro.json and ships no file under nitrogen/generated/ (repeatable)
                   --max-size <n[kb|mb]>   default 10mb
                   --source-maps deny|allow  default deny
                   --deny-config <file>    JSON { deny, allow, replaceDefaults, sourceMaps }
                   --snapshot-dir <dir> [--update-snapshot]
  leaks          Scan native artifacts for build-machine paths (an .aar, a Maven directory, an
                 .xcframework or a zip of one, a symbols directory; nested zips and jars included)
                   <path>...            files or directories to scan
                   --forbid <text>      also forbid this substring, case-insensitive (repeatable);
                                        ${LEAK_FORBID_ENV} adds more, comma or newline separated
                   --json               one JSON document on stdout
                 Always forbidden: /Users/<name>, /home/<name>, /var/folders/, C:\\Users\\.

Exit codes: 0 ok, 1 findings or operation failed, 2 usage error.`;

function fail(code: number, message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function parsePort(value: string | undefined): number {
  const port = value === undefined ? DEFAULT_PORT : Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new UsageError(`--port ${value} is not a valid port`);
  return port;
}

function parseSize(value: string | undefined): number {
  if (value === undefined) return 10 * 1024 * 1024;
  const match = /^(\d+(?:\.\d+)?)\s*(b|kb|kib|mb|mib)?$/i.exec(value.trim());
  if (!match) throw new UsageError(`--max-size ${value} is not a size (examples: 500kb, 10mb, 2048)`);
  const unit = (match[2] ?? "b").toLowerCase();
  const factor = unit.startsWith("k") ? 1024 : unit.startsWith("m") ? 1024 * 1024 : 1;
  return Math.floor(Number(match[1]) * factor);
}

function packageNames(listFile: string): string[] {
  return resolvePackageDirs([], listFile).map(
    (dir) => JSON.parse(readFileSync(resolve(dir, "package.json"), "utf8")).name as string,
  );
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "-h") {
    process.stdout.write(`${USAGE}\n`);
    return command ? 0 : 2;
  }

  if (command === "start" || command === "status" || command === "stop") {
    const { values } = parseArgs({
      args: rest,
      strict: true,
      options: {
        port: { type: "string" },
        home: { type: "string" },
        offline: { type: "boolean", default: false },
        local: { type: "string", multiple: true, default: [] },
        list: { type: "string" },
        node: { type: "string" },
      },
    });
    const port = parsePort(values.port);
    const home = resolve(values.home ?? defaultHome(port));
    if (command === "status") {
      const up = await ping(port);
      process.stdout.write(`${up ? "up" : "down"} ${registryUrl(port)}\n`);
      return up ? 0 : 1;
    }
    if (command === "stop") {
      const stopped = await stopRegistry(home, port);
      process.stdout.write(stopped ? `stopped ${registryUrl(port)}\n` : `not running (${home})\n`);
      return 0;
    }
    const { local: localFlags = [], list } = values;
    const localPackages = [...localFlags, ...(list ? packageNames(list) : [])];
    const { url, pid, upstream } = await startRegistry({ port, home, proxy: !values.offline, localPackages, node: values.node });
    process.stdout.write(
      `started ${url} (pid ${pid})\n  home   ${home}\n  proxy  ${upstream ? `on, reads only, ${upstream}` : "off"}\n` +
        `  local  ${localPackages.length > 0 ? localPackages.join(" ") : "(none)"}\n`,
    );
    return 0;
  }

  if (command === "publish-local") {
    const { values, positionals } = parseArgs({
      args: rest,
      strict: true,
      allowPositionals: true,
      options: {
        registry: { type: "string" },
        home: { type: "string" },
        list: { type: "string" },
        staging: { type: "string" },
        tag: { type: "string", default: "latest" },
        "force-unpublish-local": { type: "boolean", default: false },
      },
    });
    if (!values.registry) throw new UsageError("publish-local needs --registry <url> naming the local registry");
    const registry = assertLocalRegistry(values.registry);
    const dirs = resolvePackageDirs(positionals, values.list);
    const localSet = loadLocalSet(registry, values.home);
    const staging = resolve(values.staging ?? defaultStaging("publish-local"));
    const outcomes = await publishLocal(dirs, {
      registry,
      localSet,
      staging,
      tag: values.tag!,
      forceUnpublishLocal: values["force-unpublish-local"]!,
    });
    for (const o of outcomes) {
      if (o.status === "failed") process.stderr.write(`failed ${o.name ? `${o.name}@${o.version}` : o.dir}: ${o.error}\n`);
      else process.stdout.write(`${o.status} ${o.name}@${o.version} ${o.integrity}\n`);
    }
    return outcomes.some((o) => o.status === "failed") ? 1 : 0;
  }

  if (command === "audit") {
    const { values, positionals } = parseArgs({
      args: rest,
      strict: true,
      allowPositionals: true,
      options: {
        list: { type: "string" },
        staging: { type: "string" },
        tarball: { type: "string", multiple: true, default: [] },
        json: { type: "boolean", default: false },
        "require-compiled": { type: "boolean", default: false },
        "require-node-bin": { type: "boolean", default: false },
        "allow-nitrogen-imports": { type: "string", multiple: true, default: [] },
        "max-size": { type: "string" },
        "source-maps": { type: "string", default: "deny" },
        "deny-config": { type: "string" },
        "snapshot-dir": { type: "string" },
        "update-snapshot": { type: "boolean", default: false },
      },
    });
    const sourceMaps = values["source-maps"];
    if (sourceMaps !== "deny" && sourceMaps !== "allow") throw new UsageError("--source-maps must be deny or allow");
    let denyConfig: DenyConfig | undefined;
    if (values["deny-config"]) {
      try {
        denyConfig = JSON.parse(readFileSync(values["deny-config"], "utf8"));
      } catch (error) {
        throw new UsageError(`--deny-config ${values["deny-config"]}: ${(error as Error).message}`);
      }
    }
    if (values["update-snapshot"] && !values["snapshot-dir"]) throw new UsageError("--update-snapshot needs --snapshot-dir");
    const options = {
      requireCompiled: values["require-compiled"]!,
      requireNodeBin: values["require-node-bin"]!,
      allowNitrogenImports: values["allow-nitrogen-imports"] ?? [],
      maxSizeBytes: parseSize(values["max-size"]),
      sourceMaps: sourceMaps as "deny" | "allow",
      denyConfig,
      snapshotDir: values["snapshot-dir"] ? resolve(values["snapshot-dir"]) : undefined,
      updateSnapshot: values["update-snapshot"]!,
    };
    const tarballs = values.tarball ?? [];
    const dirs = tarballs.length > 0 && positionals.length === 0 && !values.list ? [] : resolvePackageDirs(positionals, values.list);
    const staging = resolve(values.staging ?? defaultStaging("pack-audit"));
    const reports: AuditReport[] = [];
    for (const tarball of tarballs) reports.push(auditTarball(resolve(tarball), options));
    for (const dir of dirs) {
      const tarball = packDirectory(dir, staging);
      const sourceManifest = JSON.parse(readFileSync(resolve(dir, "package.json"), "utf8"));
      reports.push(auditTarball(tarball, { ...options, sourceManifest }));
    }
    const ok = reports.every((r) => r.ok);
    if (values.json) process.stdout.write(`${JSON.stringify({ ok, packages: reports }, null, 2)}\n`);
    else process.stdout.write(`${reports.map(formatReport).join("\n\n")}\n`);
    return ok ? 0 : 1;
  }

  if (command === "leaks") {
    const { values, positionals } = parseArgs({
      args: rest,
      strict: true,
      allowPositionals: true,
      options: {
        forbid: { type: "string", multiple: true, default: [] },
        json: { type: "boolean", default: false },
      },
    });
    if (positionals.length === 0) throw new UsageError("leaks needs at least one file or directory to scan");
    const inputs = positionals.map((path) => resolve(path));
    for (const input of inputs) if (!existsSync(input)) throw new UsageError(`${input} does not exist`);
    const forbid = [...(values.forbid ?? []), ...forbiddenFromEnvironment()];
    const result = await scanForLeaks(inputs, { forbid });
    const ok = result.findings.length === 0;
    if (values.json) process.stdout.write(`${JSON.stringify({ ok, ...result }, null, 2)}\n`);
    else process.stdout.write(`${formatLeakReport(result)}\n`);
    return ok ? 0 : 1;
  }

  throw new UsageError(`unknown command "${command}"\n\n${USAGE}`);
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (error instanceof UsageError || error instanceof LocalRegistryError) fail(2, `error: ${error.message}`);
  if ((error as { code?: string }).code?.startsWith("ERR_PARSE_ARGS")) fail(2, `error: ${(error as Error).message}`);
  if (error instanceof RegistryError || error instanceof LocalSetError) fail(1, `error: ${error.message}`);
  fail(1, `error: ${(error as Error).stack ?? String(error)}`);
}
