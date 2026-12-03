import { readFileSync } from "node:fs";

export type TarEntry = { path: string; size: number; data: Uint8Array };

const BLOCK = 512;

function readString(buf: Uint8Array, offset: number, length: number): string {
  const slice = buf.subarray(offset, offset + length);
  const end = slice.indexOf(0);
  return new TextDecoder().decode(end === -1 ? slice : slice.subarray(0, end));
}

function readOctal(buf: Uint8Array, offset: number, length: number): number {
  const text = readString(buf, offset, length).trim();
  return text === "" ? 0 : Number.parseInt(text, 8);
}

function parsePax(data: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  const text = new TextDecoder().decode(data);
  let i = 0;
  while (i < text.length) {
    const space = text.indexOf(" ", i);
    if (space === -1) break;
    const len = Number.parseInt(text.slice(i, space), 10);
    if (!Number.isFinite(len) || len <= 0) break;
    const record = text.slice(space + 1, i + len - 1);
    const eq = record.indexOf("=");
    if (eq !== -1) out[record.slice(0, eq)] = record.slice(eq + 1);
    i += len;
  }
  return out;
}

/**
 * Reads a gzipped tarball and returns its regular files. The first path
 * segment (npm's `package/`) is stripped. Handles ustar prefixes, pax `path`
 * records and GNU long names, so deep paths keep their full name.
 */
export function readTarball(path: string): TarEntry[] {
  const buf = Bun.gunzipSync(readFileSync(path));
  const entries: TarEntry[] = [];
  let offset = 0;
  let pendingPath: string | undefined;
  while (offset + BLOCK <= buf.length) {
    const header = buf.subarray(offset, offset + BLOCK);
    if (header.every((b) => b === 0)) break;
    const size = readOctal(header, 124, 12);
    const type = String.fromCharCode(header[156] || 48);
    const dataStart = offset + BLOCK;
    const data = buf.subarray(dataStart, dataStart + size);
    offset = dataStart + Math.ceil(size / BLOCK) * BLOCK;

    if (type === "x") {
      const pax = parsePax(data);
      if (pax.path) pendingPath = pax.path;
      continue;
    }
    if (type === "L") {
      pendingPath = readString(data, 0, data.length);
      continue;
    }
    if (type === "g") continue;

    let name = readString(header, 0, 100);
    const magic = readString(header, 257, 6);
    const prefix = magic.startsWith("ustar") ? readString(header, 345, 155) : "";
    if (prefix) name = `${prefix}/${name}`;
    if (pendingPath) name = pendingPath;
    pendingPath = undefined;

    if (type !== "0" && type !== "\0" && type !== "7") continue;
    const stripped = name.replace(/^\.?\/?[^/]+\//, "");
    entries.push({ path: stripped, size, data: new Uint8Array(data) });
  }
  return entries;
}
