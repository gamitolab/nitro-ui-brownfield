#!/usr/bin/env bun
/**
 * A stand-in for the public registry, for tests only. Runs as its own process
 * (the tests block their own thread in spawnSync) and appends every request as
 * "<METHOD> <decoded path>" to the log file. It serves one public package,
 * <name>@1.0.0, from the given tarball; everything else is 404.
 *
 * Usage: bun test/fake-uplink.ts <log-file> <package-name> <tarball>
 * Prints "port <n>" on stdout once listening on 127.0.0.1.
 */
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";

const [logFile, name, tarballPath] = process.argv.slice(2);
if (!logFile || !name || !tarballPath) {
  process.stderr.write("usage: fake-uplink.ts <log-file> <package-name> <tarball>\n");
  process.exit(2);
}
const tarball = readFileSync(tarballPath);
const integrity = `sha512-${createHash("sha512").update(tarball).digest("base64")}`;
const shasum = createHash("sha1").update(tarball).digest("hex");
const tarballName = `${name.split("/").pop()}-1.0.0.tgz`;

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(req) {
    const url = new URL(req.url);
    const path = decodeURIComponent(url.pathname);
    appendFileSync(logFile, `${req.method} ${path}\n`);
    if (path === `/${name}`) {
      return Response.json({
        name,
        "dist-tags": { latest: "1.0.0" },
        versions: {
          "1.0.0": {
            name,
            version: "1.0.0",
            dist: { tarball: `http://127.0.0.1:${server.port}/${name}/-/${tarballName}`, integrity, shasum },
          },
        },
      });
    }
    if (path === `/${name}/-/${tarballName}`) {
      return new Response(tarball, { headers: { "content-type": "application/octet-stream" } });
    }
    return Response.json({ error: "not found" }, { status: 404 });
  },
});
process.stdout.write(`port ${server.port}\n`);
