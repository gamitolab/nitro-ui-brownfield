import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { UsageError } from "./pack.ts";

/**
 * The set of package names a registry keeps local. With the proxy on, these
 * names are never requested from the uplink, so they never leave this machine.
 * Written by `start` into the registry home and read by `publish-local`.
 */
export type LocalSet = { port: number; proxy: boolean; upstream?: string; local: string[] };

export class LocalSetError extends Error {}

export const LOCAL_SET_FILE = "local-set.json";

const NAME_PART = "[a-z0-9~][a-z0-9._~-]*";
const EXACT = new RegExp(`^(?:@${NAME_PART}/)?${NAME_PART}$`);
/** `@scope/*`, `@scope/prefix*` or `prefix*`: one trailing `*`, nothing else glob-like. */
const PREFIX = new RegExp(`^(?:@${NAME_PART}/(?:[a-z0-9._~-]*)|${NAME_PART})\\*$`);

/**
 * Accepts an exact package name or a prefix pattern with one trailing `*`.
 * Anything else is refused, so this module and Verdaccio's glob matching agree
 * on every name.
 */
export function validateLocalEntry(entry: string): void {
  if (EXACT.test(entry) || PREFIX.test(entry)) return;
  throw new UsageError(
    `--local ${JSON.stringify(entry)} is not a package name or a prefix pattern (examples: my-lib, @scope/*, @scope/ui-*, my-prefix-*)`,
  );
}

/** True when the name is covered by an entry of the local set. */
export function matchesLocal(name: string, entries: string[]): boolean {
  return entries.some((entry) => {
    if (!entry.endsWith("*")) return entry === name;
    const prefix = entry.slice(0, -1);
    return name.startsWith(prefix) && !name.slice(prefix.length).includes("/") && name.length > prefix.length;
  });
}

export function writeLocalSet(home: string, set: LocalSet): void {
  writeFileSync(join(home, LOCAL_SET_FILE), `${JSON.stringify(set, null, 2)}\n`);
}

/** Reads the record from a registry home; undefined when there is none. */
export function readLocalSet(home: string): LocalSet | undefined {
  const file = join(home, LOCAL_SET_FILE);
  if (!existsSync(file)) return undefined;
  let data: Partial<LocalSet>;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new LocalSetError(`${file} is not valid JSON: ${(error as Error).message}`);
  }
  const { port, proxy, upstream, local } = data;
  if (typeof port !== "number" || typeof proxy !== "boolean" || !Array.isArray(local)) {
    throw new LocalSetError(`${file} does not hold a local set record`);
  }
  return { port, proxy, upstream, local: local.map(String) };
}

/**
 * Refuses names a proxying registry would look up on the uplink. With the proxy
 * off there is no uplink and no restriction.
 */
export function assertPublishable(names: string[], set: LocalSet, home: string): void {
  const { proxy, local } = set;
  if (!proxy) return;
  const outside = names.filter((name) => !matchesLocal(name, local));
  if (outside.length === 0) return;
  const flags = outside.map((name) => `--local ${name}`).join(" ");
  throw new LocalSetError(
    `refusing to publish ${outside.join(", ")}: not in the local set of the registry on port ${set.port}, ` +
      "which proxies reads to an uplink, so the name would be looked up on the public registry. " +
      `Restart the registry with the name declared: bun src/cli.ts stop --port ${set.port} --home ${home} && ` +
      `bun src/cli.ts start --port ${set.port} --home ${home} ${flags} (or --list <file>, or a pattern such as @scope/*), ` +
      "or start it with --offline.",
  );
}
