import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Subprocess } from "bun";
import { cleanPackage, freePort, isListening, makeTarball, runCli, scratch } from "./helpers.ts";

setDefaultTimeout(120_000);

const FAKE_UPLINK = join(import.meta.dir, "fake-uplink.ts");
const id = () => Math.random().toString(36).slice(2, 8);

/** Starts the fake public registry as its own process. */
async function startFakeUplink(log: string, publicName: string): Promise<{ proc: Subprocess; url: string }> {
  const tarball = makeTarball(
    { name: publicName, version: "1.0.0", license: "MIT", main: "index.js" },
    { "index.js": "module.exports = 1;\n", LICENSE: "MIT\n" },
  );
  writeFileSync(log, "");
  const proc = Bun.spawn([process.execPath, FAKE_UPLINK, log, publicName, tarball], { stdout: "pipe", stderr: "inherit" });
  const reader = proc.stdout.getReader();
  let text = "";
  while (!/port \d+\n/.test(text)) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`fake uplink exited: ${text}`);
    text += new TextDecoder().decode(value);
  }
  reader.releaseLock();
  const port = Number(/port (\d+)/.exec(text)![1]);
  return { proc, url: `http://127.0.0.1:${port}/` };
}

/** npm install in a fresh consumer pointed at the registry, async so the fake uplink keeps answering. */
async function npmInstall(registry: string, name: string) {
  const consumer = scratch("consumer");
  writeFileSync(join(consumer, ".npmrc"), `registry=${registry}\n`);
  writeFileSync(join(consumer, "package.json"), '{"name":"consumer","version":"0.0.0","private":true}\n');
  const proc = Bun.spawn(
    ["npm", "install", name, "--cache", join(consumer, ".npm-cache"), "--no-audit", "--no-fund", "--fetch-retries", "0"],
    {
      cwd: consumer,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, npm_config_userconfig: join(consumer, ".npmrc") },
    },
  );
  const [code, out, err] = await Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  return { code, output: `${out}${err}`, consumer };
}

describe("start with the proxy on", () => {
  test("refuses an empty local set and names both ways out", () => {
    const port = freePort();
    const home = scratch("home-empty-set");
    const result = runCli(["start", "--port", String(port), "--home", home]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("--local");
    expect(result.stderr).toContain("--list");
    expect(result.stderr).toContain("--offline");
    expect(isListening(port)).toBe(false);
    expect(existsSync(join(home, "config.yaml"))).toBe(false);
  });

  test("refuses a local pattern it cannot match the way Verdaccio does", () => {
    const port = freePort();
    for (const bad of ["*", "**", "p2-{a,b}", "@scope/a*b", "p2-?x"]) {
      const result = runCli(["start", "--port", String(port), "--home", scratch("home-bad"), "--local", bad]);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain(bad);
    }
    expect(isListening(port)).toBe(false);
  });

  test("refuses a test uplink that is not on loopback", () => {
    const port = freePort();
    const result = runCli(["start", "--port", String(port), "--home", scratch("home-uplink"), "--local", "p2-x"], {
      LOCAL_REGISTRY_TEST_UPLINK: "https://registry.npmjs.invalid/",
    });
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("not a local registry");
    expect(isListening(port)).toBe(false);
  });
});

describe("publish-local without a record of the registry's local set", () => {
  test("refuses before packing when the home has no record", () => {
    const staging = scratch("staging");
    const port = freePort();
    const result = runCli([
      "publish-local",
      "--registry",
      `http://127.0.0.1:${port}/`,
      "--home",
      scratch("home-norecord"),
      "--staging",
      staging,
      cleanPackage(),
    ]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("--home");
    expect(readdirSync(staging)).toEqual([]);
  });
});

describe("proxying registry with a fake uplink", () => {
  const run = id();
  const exactScoped = `@p2own${run}/declared`;
  const exactUnscoped = `p2own-${run}-exact`;
  const patternScope = `@p2pat${run}`;
  const patternPrefix = `p2pre-${run}-`;
  const publishedByScope = `${patternScope}/published`;
  const publishedByPrefix = `${patternPrefix}published`;
  const unpublishedByScope = `${patternScope}/never-published`;
  const undeclared = `p2-undeclared-${run}`;
  const publicName = `p2-public-${run}`;
  const ours = [exactScoped, exactUnscoped, publishedByScope, publishedByPrefix, unpublishedByScope, undeclared];

  const port = freePort();
  const home = scratch("home-proxy");
  const log = join(scratch("uplink"), "requests.log");
  const registry = `http://127.0.0.1:${port}/`;
  let uplink: { proc: Subprocess; url: string };

  const uplinkLog = () => readFileSync(log, "utf8");

  beforeAll(async () => {
    uplink = await startFakeUplink(log, publicName);
    const result = runCli(
      [
        "start",
        "--port",
        String(port),
        "--home",
        home,
        "--local",
        exactScoped,
        "--local",
        exactUnscoped,
        "--local",
        `${patternScope}/*`,
        "--local",
        `${patternPrefix}*`,
      ],
      { LOCAL_REGISTRY_TEST_UPLINK: uplink.url },
    );
    if (result.code !== 0) throw new Error(`start failed: ${result.stdout}\n${result.stderr}`);
  });

  afterAll(() => {
    runCli(["stop", "--port", String(port), "--home", home]);
    uplink?.proc.kill();
  });

  test("the config points at the fake uplink, never the public registry", () => {
    const yaml = readFileSync(join(home, "config.yaml"), "utf8");
    expect(yaml).toContain(`url: ${uplink.url}`);
    expect(yaml).not.toContain("registry.npmjs.org");
  });

  test("the home records the local set", () => {
    const record = JSON.parse(readFileSync(join(home, "local-set.json"), "utf8"));
    expect(record.proxy).toBe(true);
    expect(record.port).toBe(port);
    const { local } = record;
    expect(local).toEqual([exactScoped, exactUnscoped, `${patternScope}/*`, `${patternPrefix}*`]);
  });

  test("publish-local refuses an undeclared name before packing or any request", () => {
    const staging = scratch("staging");
    const dir = cleanPackage({ name: undeclared, dependencies: {} });
    const result = runCli(["publish-local", "--registry", registry, "--staging", staging, dir]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(undeclared);
    expect(result.stderr).toContain("--local");
    expect(result.stderr).toContain("start");
    expect(readdirSync(staging)).toEqual([]);
    expect(uplinkLog()).not.toContain(undeclared);
  });

  test("publish-local publishes declared names (exact and pattern) without asking the uplink", () => {
    for (const name of [exactScoped, exactUnscoped, publishedByScope, publishedByPrefix]) {
      const dir = cleanPackage({ name, version: "1.0.0", dependencies: {} });
      const first = runCli(["publish-local", "--registry", registry, "--staging", scratch("staging"), dir]);
      expect(first.stderr).toBe("");
      expect(first.stdout).toContain(`published ${name}@1.0.0`);
      const again = runCli(["publish-local", "--registry", registry, "--staging", scratch("staging"), dir]);
      expect(again.stdout).toContain(`unchanged ${name}@1.0.0`);
    }
    for (const name of ours) expect(uplinkLog()).not.toContain(name);
  });

  test("a consumer installs a published local name from local storage", async () => {
    const { code, output, consumer } = await npmInstall(registry, publishedByPrefix);
    expect(output).not.toContain("ERR");
    expect(code).toBe(0);
    const lock = JSON.parse(readFileSync(join(consumer, "package-lock.json"), "utf8"));
    expect(lock.packages[`node_modules/${publishedByPrefix}`].resolved).toStartWith(registry);
  });

  test("a declared local name not yet published is not found locally, and the uplink never hears of it", async () => {
    const { code, output } = await npmInstall(registry, unpublishedByScope);
    expect(code).not.toBe(0);
    expect(output).toContain("E404");
    expect(uplinkLog()).not.toContain(unpublishedByScope);
  });

  test("a non-local package is proxied through the uplink (positive control)", async () => {
    const { code, output, consumer } = await npmInstall(registry, publicName);
    expect(output).not.toContain("ERR");
    expect(code).toBe(0);
    expect(existsSync(join(consumer, "node_modules", publicName, "index.js"))).toBe(true);
    expect(uplinkLog()).toContain(`GET /${publicName}\n`);
  });

  test("no name of ours ever reached the uplink", () => {
    const seen = uplinkLog();
    expect(seen.length).toBeGreaterThan(0);
    for (const name of ours) expect(seen).not.toContain(name);
    expect(seen).not.toContain(`p2own${run}`);
    expect(seen).not.toContain(`p2pat${run}`);
  });
});
