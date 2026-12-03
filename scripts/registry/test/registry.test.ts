import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderConfig } from "../src/registry.ts";
import { cleanPackage, freePort, isListening, runCli, scratch } from "./helpers.ts";

setDefaultTimeout(60_000);

describe("renderConfig", () => {
  test("proxy mode: uplink to the public registry for reads, local names never proxied", () => {
    const yaml = renderConfig({ home: "/h", proxy: true, localPackages: ["my-lib", "@scope/x"] });
    expect(yaml).toContain("url: https://registry.npmjs.org/");
    expect(yaml).toMatch(/'my-lib':\n(?: {4}.*\n)*? {4}access:/);
    const localBlock = yaml.split("'my-lib':")[1]!.split("'**':")[0]!;
    expect(localBlock).not.toContain("proxy:");
    const catchAll = yaml.split("'**':")[1]!;
    expect(catchAll).toContain("proxy: npmjs");
    expect(yaml).not.toMatch(/^listen:/m);
  });

  test("offline mode: no uplinks at all", () => {
    const yaml = renderConfig({ home: "/h", proxy: false, localPackages: [] });
    expect(yaml).not.toContain("registry.npmjs.org");
    expect(yaml).not.toContain("proxy:");
  });
});

describe("registry lifecycle", () => {
  const port = freePort();
  const home = scratch("home");
  const registry = `http://127.0.0.1:${port}/`;

  beforeAll(() => {
    const result = runCli(["start", "--port", String(port), "--home", home, "--offline"]);
    if (result.code !== 0) throw new Error(`start failed: ${result.stdout}\n${result.stderr}`);
  });

  afterAll(() => {
    runCli(["stop", "--port", String(port), "--home", home]);
  });

  test("status reports the registry up on 127.0.0.1", () => {
    const result = runCli(["status", "--port", String(port), "--home", home]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain(registry);
    expect(isListening(port)).toBe(true);
  });

  test("storage, config and pid live in the home directory", () => {
    expect(existsSync(join(home, "config.yaml"))).toBe(true);
    expect(existsSync(join(home, "storage"))).toBe(true);
    expect(readFileSync(join(home, "verdaccio.pid"), "utf8").trim()).toMatch(/^\d+$/);
  });

  test("a second start on the busy port fails with a clear message", () => {
    const other = scratch("home2");
    const result = runCli(["start", "--port", String(port), "--home", other, "--offline"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`port ${port}`);
    expect(result.stderr).toContain("already in use");
  });

  test("start refuses a home inside the repository", () => {
    const inside = join(import.meta.dir, "..", "tmp-home-should-not-exist");
    const result = runCli(["start", "--port", String(freePort()), "--home", inside, "--offline"]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("outside the repository");
    expect(existsSync(inside)).toBe(false);
  });

  describe("publish-local", () => {
    test("publishes, then skips an identical tarball, then refuses a different one", () => {
      const dir = cleanPackage({ version: "0.1.0-alpha.1" });
      const name = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name;
      const staging = scratch("staging");

      const first = runCli(["publish-local", "--registry", registry, "--staging", staging, dir]);
      expect(first.stderr).toBe("");
      expect(first.code).toBe(0);
      expect(first.stdout).toContain(`published ${name}@0.1.0-alpha.1`);

      const again = runCli(["publish-local", "--registry", registry, "--staging", scratch("staging"), dir]);
      expect(again.code).toBe(0);
      expect(again.stdout).toContain(`unchanged ${name}@0.1.0-alpha.1`);

      writeFileSync(join(dir, "dist", "index.js"), "export const a = 2;\n");
      const changed = runCli(["publish-local", "--registry", registry, "--staging", scratch("staging"), dir]);
      expect(changed.code).toBe(1);
      expect(changed.stderr).toContain(`${name}@0.1.0-alpha.1`);
      expect(changed.stderr).toContain("different tarball");
      expect(changed.stderr).toContain("--force-unpublish-local");

      const forced = runCli([
        "publish-local",
        "--registry",
        registry,
        "--staging",
        scratch("staging"),
        "--force-unpublish-local",
        dir,
      ]);
      expect(forced.code).toBe(0);
      expect(forced.stdout).toContain(`replaced ${name}@0.1.0-alpha.1`);
    });

    test("an installed package comes from the local registry", async () => {
      const dir = cleanPackage({ version: "2.0.0", dependencies: {} });
      const name = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name;
      expect(runCli(["publish-local", "--registry", registry, "--staging", scratch("staging"), dir]).code).toBe(0);

      const consumer = scratch("consumer");
      writeFileSync(join(consumer, ".npmrc"), `registry=${registry}\n`);
      writeFileSync(join(consumer, "package.json"), '{"name":"consumer","version":"0.0.0","private":true}\n');
      const install = Bun.spawnSync(
        ["npm", "install", name, "--cache", join(consumer, ".npm-cache"), "--no-audit", "--no-fund"],
        { cwd: consumer, stdout: "pipe", stderr: "pipe", env: { ...process.env, npm_config_userconfig: join(consumer, ".npmrc") } },
      );
      expect(install.exitCode).toBe(0);
      const lock = JSON.parse(readFileSync(join(consumer, "package-lock.json"), "utf8"));
      expect(lock.packages[`node_modules/${name}`].resolved).toStartWith(`http://127.0.0.1:${port}/`);
      expect(existsSync(join(consumer, "node_modules", name, "dist", "index.js"))).toBe(true);
    });

    test("refuses a registry that is not on localhost before packing or spawning anything", () => {
      const staging = scratch("staging");
      const dir = cleanPackage();
      const result = runCli(["publish-local", "--registry", "https://registry.npmjs.invalid/", "--staging", staging, dir]);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain("not a local registry");
      expect(Bun.spawnSync(["ls", staging]).stdout.toString().trim()).toBe("");
    });

    test("requires --registry", () => {
      const result = runCli(["publish-local", cleanPackage()]);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain("--registry");
    });

    test("refuses a tarball whose publishConfig points at a non-local registry", () => {
      const dir = cleanPackage({ publishConfig: { registry: "https://registry.npmjs.org/" } });
      const result = runCli(["publish-local", "--registry", registry, "--staging", scratch("staging"), dir]);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("publishConfig.registry");
    });

    test("publishes a scoped package and skips it when identical", () => {
      const scoped = `@p2scope/fixture-${Math.random().toString(36).slice(2, 8)}`;
      const dir = cleanPackage({ name: scoped, version: "1.0.0" });
      const first = runCli(["publish-local", "--registry", registry, "--staging", scratch("staging"), dir]);
      expect(first.stderr).toBe("");
      expect(first.stdout).toContain(`published ${scoped}@1.0.0`);
      const again = runCli(["publish-local", "--registry", registry, "--staging", scratch("staging"), dir]);
      expect(again.code).toBe(0);
      expect(again.stdout).toContain(`unchanged ${scoped}@1.0.0`);
    });

    test("stop with a home that did not start the registry fails and leaves it running", () => {
      const result = runCli(["stop", "--port", String(port), "--home", scratch("wrong-home")]);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("--home");
      expect(isListening(port)).toBe(true);
    });

    test("reads the package list from a data file", () => {
      const a = cleanPackage();
      const b = cleanPackage();
      const list = join(scratch("list"), "packages.json");
      writeFileSync(list, JSON.stringify({ packages: [a, b] }));
      const result = runCli(["publish-local", "--registry", registry, "--staging", scratch("staging"), "--list", list]);
      expect(result.code).toBe(0);
      expect(result.stdout.match(/published /g)?.length).toBe(2);
    });
  });
});

describe("stop", () => {
  test("stops cleanly, leaves nothing listening, and a second stop is a no-op", () => {
    const port = freePort();
    const home = scratch("home-stop");
    expect(runCli(["start", "--port", String(port), "--home", home, "--offline"]).code).toBe(0);
    const pid = Number(readFileSync(join(home, "verdaccio.pid"), "utf8").trim());
    expect(isListening(port)).toBe(true);

    const stop = runCli(["stop", "--port", String(port), "--home", home]);
    expect(stop.code).toBe(0);
    expect(stop.stdout).toContain("stopped");
    expect(isListening(port)).toBe(false);
    expect(Bun.spawnSync(["kill", "-0", String(pid)]).exitCode).not.toBe(0);
    expect(existsSync(join(home, "verdaccio.pid"))).toBe(false);

    const again = runCli(["stop", "--port", String(port), "--home", home]);
    expect(again.code).toBe(0);
    expect(again.stdout).toContain("not running");

    const status = runCli(["status", "--port", String(port), "--home", home]);
    expect(status.code).toBe(1);
  });
});
