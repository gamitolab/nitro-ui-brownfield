import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readTarball } from "../src/tar.ts";
import { scratch } from "./helpers.ts";

describe("readTarball", () => {
  test("lists files with sizes, strips the top directory and keeps long paths", () => {
    const root = scratch("tar");
    const longDir = join("package", "nitrogen", "generated", "a".repeat(60), "b".repeat(60));
    mkdirSync(join(root, longDir), { recursive: true });
    writeFileSync(join(root, "package", "package.json"), '{"name":"x","version":"1.0.0"}');
    writeFileSync(join(root, longDir, "file.cjs"), "12345");
    const tgz = join(root, "out.tgz");
    const proc = Bun.spawnSync(["tar", "-czf", tgz, "-C", root, "package"], {
      stderr: "pipe",
      env: { ...process.env, COPYFILE_DISABLE: "1" },
    });
    expect(proc.exitCode).toBe(0);

    const entries = readTarball(tgz);
    const paths = entries.map((e) => e.path).sort();
    const longPath = `nitrogen/generated/${"a".repeat(60)}/${"b".repeat(60)}/file.cjs`;
    expect(paths).toEqual([longPath, "package.json"]);
    expect(entries.find((e) => e.path === longPath)?.size).toBe(5);
    expect(new TextDecoder().decode(entries.find((e) => e.path === "package.json")?.data)).toContain(
      '"name":"x"',
    );
  });
});
