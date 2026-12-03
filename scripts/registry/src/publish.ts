import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { assertLocalRegistry, LocalRegistryError } from "./guard.ts";
import { assertPublishable, type LocalSet } from "./localset.ts";
import { integrityOf, packDirectory, UsageError } from "./pack.ts";
import { readTarball } from "./tar.ts";

export type PublishOutcome =
  | { status: "published" | "unchanged" | "replaced"; name: string; version: string; integrity: string }
  | { status: "failed"; dir: string; name?: string; version?: string; error: string };

export type PublishOptions = {
  registry: URL;
  staging: string;
  forceUnpublishLocal: boolean;
  tag: string;
  /** The local set of the target registry and its home; a proxying registry only accepts names in it. */
  localSet: { set: LocalSet; home: string };
};

/** Environment for npm with every inherited npm setting removed. */
export function cleanNpmEnv(userconfig: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (/^npm_config_/i.test(k) || /^NPM_TOKEN$/i.test(k)) continue;
    env[k] = v;
  }
  env.npm_config_userconfig = userconfig;
  return env;
}

/**
 * A throwaway npm config that only knows the local registry. The token comes
 * from a user created on the local Verdaccio through its HTTP API, so nothing
 * is written to ~/.npmrc and no npm login runs.
 */
async function localNpmConfig(registry: URL): Promise<{ dir: string; userconfig: string; globalconfig: string }> {
  const user = `publish-local-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const res = await fetch(new URL(`-/user/org.couchdb.user:${user}`, registry), {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: user, password: `local-only-${Math.random().toString(36).slice(2)}` }),
  });
  const body = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
  if (!res.ok || !body.token) {
    throw new Error(`could not create a local publish user on ${registry.href}: ${res.status} ${body.error ?? ""}`.trim());
  }
  const dir = mkdtempSync(join(tmpdir(), "publish-local-npmrc-"));
  const userconfig = join(dir, "npmrc");
  const globalconfig = join(dir, "global-npmrc");
  const authKey = `//${registry.host}${registry.pathname}:_authToken`;
  writeFileSync(userconfig, `registry=${registry.href}\n${authKey}=${body.token}\n`, { mode: 0o600 });
  writeFileSync(globalconfig, "", { mode: 0o600 });
  return { dir, userconfig, globalconfig };
}

function npm(args: string[], registry: URL, config: { userconfig: string; globalconfig: string }, scope?: string) {
  assertLocalRegistry(registry.href);
  const full = [
    ...args,
    "--registry",
    registry.href,
    "--userconfig",
    config.userconfig,
    "--globalconfig",
    config.globalconfig,
  ];
  if (scope) full.push(`--${scope}:registry=${registry.href}`);
  const proc = Bun.spawnSync(["npm", ...full], { stdout: "pipe", stderr: "pipe", env: cleanNpmEnv(config.userconfig) });
  return { code: proc.exitCode ?? -1, out: `${proc.stdout.toString()}${proc.stderr.toString()}` };
}

/** dist.integrity of name@version on the registry, or undefined when the registry does not have it. */
async function registryIntegrity(registry: URL, name: string, version: string): Promise<string | undefined> {
  const res = await fetch(new URL(`${name.replace("/", "%2f")}/${encodeURIComponent(version)}`, registry), {
    headers: { accept: "application/json" },
  });
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`GET ${name}@${version} from ${registry.href} returned ${res.status}`);
  const body = (await res.json()) as { dist?: { integrity?: string } };
  return body.dist?.integrity;
}

/** Packs each directory and publishes the tarball to the local registry only. */
export async function publishLocal(dirs: string[], options: PublishOptions): Promise<PublishOutcome[]> {
  const registry = assertLocalRegistry(options.registry.href);
  // Before packing and before any request: a proxying registry would look up a
  // name outside its local set on the uplink.
  const names = dirs.map((dir) => {
    try {
      return String(JSON.parse(readFileSync(resolve(dir, "package.json"), "utf8")).name);
    } catch (error) {
      throw new UsageError(`${dir}: cannot read the package name from package.json: ${(error as Error).message}`);
    }
  });
  assertPublishable(names, options.localSet.set, options.localSet.home);
  const config = await localNpmConfig(registry);
  try {
    return await publishEach(dirs, registry, config, options);
  } finally {
    rmSync(config.dir, { recursive: true, force: true });
  }
}

async function publishEach(
  dirs: string[],
  registry: URL,
  config: { userconfig: string; globalconfig: string },
  options: PublishOptions,
): Promise<PublishOutcome[]> {
  const outcomes: PublishOutcome[] = [];
  for (const dir of dirs) {
    let name: string | undefined;
    let version: string | undefined;
    try {
      const tarball = packDirectory(dir, options.staging);
      const manifestEntry = readTarball(tarball).find((e) => e.path === "package.json");
      if (!manifestEntry) throw new Error("the tarball has no package.json");
      const manifest = JSON.parse(new TextDecoder().decode(manifestEntry.data)) as Record<string, any>;
      name = String(manifest.name);
      version = String(manifest.version);
      const publishRegistry = manifest.publishConfig?.registry;
      if (publishRegistry !== undefined) {
        try {
          assertLocalRegistry(String(publishRegistry));
        } catch (error) {
          if (error instanceof LocalRegistryError) {
            throw new Error(`publishConfig.registry in the packed manifest is ${publishRegistry}; refusing to publish anything that names a non-local registry`);
          }
          throw error;
        }
      }
      assertPublishable([name], options.localSet.set, options.localSet.home);
      if (manifest.private === true) throw new Error("the manifest has private: true; npm will not publish it");

      const integrity = integrityOf(tarball);
      const existing = await registryIntegrity(registry, name, version);
      const scope = name.startsWith("@") ? name.split("/")[0] : undefined;
      let status: "published" | "unchanged" | "replaced" = "published";
      if (existing === integrity) {
        outcomes.push({ status: "unchanged", name, version, integrity });
        continue;
      }
      if (existing !== undefined) {
        if (!options.forceUnpublishLocal) {
          throw new Error(
            `${name}@${version} is already on ${registry.href} with a different tarball (registry ${existing}, local ${integrity}). ` +
              "Bump the version, or pass --force-unpublish-local to replace it in the local registry.",
          );
        }
        const un = npm(["unpublish", `${name}@${version}`, "--force"], registry, config, scope);
        if (un.code !== 0) throw new Error(`npm unpublish ${name}@${version} from ${registry.href} failed:\n${un.out}`);
        status = "replaced";
      }
      const pub = npm(["publish", tarball, "--tag", options.tag, "--access", "public", "--ignore-scripts"], registry, config, scope);
      if (pub.code !== 0) throw new Error(`npm publish to ${registry.href} failed:\n${pub.out}`);
      const after = await registryIntegrity(registry, name, version);
      if (after !== integrity) {
        throw new Error(`after publishing, ${registry.href} reports integrity ${after ?? "(missing)"} instead of ${integrity}`);
      }
      outcomes.push({ status, name, version, integrity });
    } catch (error) {
      outcomes.push({ status: "failed", dir, name, version, error: (error as Error).message });
    }
  }
  return outcomes;
}
