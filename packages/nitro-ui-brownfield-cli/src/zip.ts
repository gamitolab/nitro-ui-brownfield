import { lstat, readdir, readFile, readlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { deflateRawSync, inflateRawSync } from 'node:zlib'

/**
 * Zip archives in JavaScript, so `nuib publish` (the SwiftPM archive of the XCFramework, the variant of an AAR) needs
 * no system archiver. The same files give the same bytes with the same nuib and JavaScript runtime: nothing of the
 * machine (time, owner, umask, directory order) is recorded. Node and Bun deflate differently, so the bytes, and the
 * SwiftPM checksum, differ between the two runtimes.
 *
 * Writing: entries sorted by path, directories included, every timestamp 1980-01-01 00:00, Unix modes normalized to
 * 0755 or 0644 (directories 0755), symbolic links stored as links (their target is the entry's data, as Info-ZIP and
 * ditto store them). Files are deflated; directories and links are stored. Only the classic format is written: an
 * archive past its limits (4 GiB, 65535 entries) is refused rather than written corrupt.
 * Reading: the central directory of a classic archive, stored or deflated entries.
 */

export class ZipError extends Error {}

export type ZipEntry = { path: string; kind: 'file'; data: Uint8Array; executable?: boolean } | { path: string; kind: 'directory' } | { path: string; kind: 'symlink'; target: string }

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

const LIMIT = 0xffffffff
/** MS-DOS date of 1980-01-01 (the earliest a zip can record) and time 00:00. */
const DOS_DATE = (0 << 9) | (1 << 5) | 1
const DOS_TIME = 0
const UTF8_FLAG = 0x0800
const S_IFREG = 0o100000
const S_IFDIR = 0o040000
const S_IFLNK = 0o120000

/** The bytes of a zip archive holding `entries`, in path order. */
export function writeZip(entries: readonly ZipEntry[]): Buffer {
  const sorted = [...entries].sort((a, b) => (zipName(a) < zipName(b) ? -1 : zipName(a) > zipName(b) ? 1 : 0))
  if (sorted.length > 0xffff) throw new ZipError(`${sorted.length} entries: a zip archive without the zip64 extension holds at most 65535`)
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  const seen = new Set<string>()
  for (const entry of sorted) {
    const name = Buffer.from(zipName(entry), 'utf8')
    if (seen.has(zipName(entry))) throw new ZipError(`${zipName(entry)} is in the archive twice`)
    seen.add(zipName(entry))
    const raw = entry.kind === 'file' ? Buffer.from(entry.data) : entry.kind === 'symlink' ? Buffer.from(entry.target, 'utf8') : Buffer.alloc(0)
    const deflate = entry.kind === 'file' && raw.length > 0
    const data = deflate ? deflateRawSync(raw, { level: 9 }) : raw
    const method = deflate ? 8 : 0
    const mode = entry.kind === 'directory' ? S_IFDIR | 0o755 : entry.kind === 'symlink' ? S_IFLNK | 0o755 : S_IFREG | (entry.executable === true ? 0o755 : 0o644)
    const crc = crc32(raw)
    if (raw.length > LIMIT || data.length > LIMIT || offset > LIMIT) throw new ZipError(`${zipName(entry)} is past the 4 GiB limit of a zip archive without the zip64 extension`)
    const needed = method === 8 || entry.kind === 'directory' ? 20 : 10

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(needed, 4)
    local.writeUInt16LE(UTF8_FLAG, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(DOS_TIME, 10)
    local.writeUInt16LE(DOS_DATE, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, name, data)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE((3 << 8) | 20, 4) // made by: Unix, so the external attributes carry the mode
    central.writeUInt16LE(needed, 6)
    central.writeUInt16LE(UTF8_FLAG, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(DOS_TIME, 12)
    central.writeUInt16LE(DOS_DATE, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(0, 30) // extra
    central.writeUInt16LE(0, 32) // comment
    central.writeUInt16LE(0, 34) // disk
    central.writeUInt16LE(0, 36) // internal attributes
    central.writeUInt32LE(((mode << 16) | (entry.kind === 'directory' ? 0x10 : 0)) >>> 0, 38)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)
    offset += local.length + name.length + data.length
  }
  const directory = Buffer.concat(centrals)
  if (offset > LIMIT || directory.length > LIMIT) throw new ZipError('the archive is past the 4 GiB limit of a zip archive without the zip64 extension')
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(sorted.length, 8)
  end.writeUInt16LE(sorted.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

function zipName(entry: ZipEntry): string {
  const path = entry.path.replace(/^\/+|\/+$/g, '')
  if (path === '' || path.split('/').some((part) => part === '' || part === '.' || part === '..')) throw new ZipError(`invalid entry path "${entry.path}"`)
  return entry.kind === 'directory' ? `${path}/` : path
}

/**
 * The entries of the directory `root`, its own name first (as `ditto -c -k --keepParent` archives it): the
 * directory, every directory, file and symbolic link under it. A symbolic link is kept as a link, never followed.
 */
export async function directoryEntries(root: string): Promise<ZipEntry[]> {
  const top = basename(root)
  const entries: ZipEntry[] = [{ path: top, kind: 'directory' }]
  for (const relative of (await readdir(root, { recursive: true })).sort()) {
    const path = join(root, relative)
    const info = await lstat(path)
    const name = `${top}/${relative.split('\\').join('/')}`
    if (info.isSymbolicLink()) entries.push({ path: name, kind: 'symlink', target: await readlink(path) })
    else if (info.isDirectory()) entries.push({ path: name, kind: 'directory' })
    else if (info.isFile()) entries.push({ path: name, kind: 'file', data: await readFile(path), executable: (info.mode & 0o111) !== 0 })
    else throw new ZipError(`${path} is neither a file, a directory nor a symbolic link`)
  }
  return entries
}

export interface ZipListing {
  path: string
  /** Uncompressed size. */
  size: number
  method: number
  /** The Unix mode, when the archive records one. */
  mode?: number
  compressedSize: number
  localOffset: number
}

/** The entries of the zip archive `bytes`, from its central directory. */
export function listZip(bytes: Uint8Array): ZipListing[] {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = -1
  for (let index = buffer.length - 22; index >= Math.max(0, buffer.length - 22 - 0xffff); index--) {
    if (buffer.readUInt32LE(index) === 0x06054b50) {
      end = index
      break
    }
  }
  if (end < 0) throw new ZipError('not a zip archive: no end of central directory record')
  const count = buffer.readUInt16LE(end + 10)
  const size = buffer.readUInt32LE(end + 12)
  const start = buffer.readUInt32LE(end + 16)
  if (count === 0xffff || size === LIMIT || start === LIMIT) throw new ZipError('a zip64 archive: not read')
  if (start + size > end) throw new ZipError('the central directory is outside the archive')
  const entries: ZipListing[] = []
  let offset = start
  for (let index = 0; index < count; index++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new ZipError('the central directory is corrupt')
    const madeBy = buffer.readUInt16LE(offset + 4) >> 8
    const method = buffer.readUInt16LE(offset + 10)
    const compressedSize = buffer.readUInt32LE(offset + 20)
    const uncompressed = buffer.readUInt32LE(offset + 24)
    const nameLength = buffer.readUInt16LE(offset + 28)
    const extraLength = buffer.readUInt16LE(offset + 30)
    const commentLength = buffer.readUInt16LE(offset + 32)
    const external = buffer.readUInt32LE(offset + 38)
    const localOffset = buffer.readUInt32LE(offset + 42)
    const path = buffer.toString('utf8', offset + 46, offset + 46 + nameLength)
    entries.push({ path, size: uncompressed, method, compressedSize, localOffset, ...(madeBy === 3 ? { mode: external >>> 16 } : {}) })
    offset += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

/** The uncompressed bytes of the entry `path` of the zip archive `bytes`, or undefined when it has none. */
export function readZipEntry(bytes: Uint8Array, path: string): Buffer | undefined {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const entry = listZip(buffer).find((item) => item.path === path)
  if (entry === undefined) return undefined
  const local = entry.localOffset
  if (buffer.readUInt32LE(local) !== 0x04034b50) throw new ZipError(`${path}: corrupt local header`)
  const dataStart = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28)
  const data = buffer.subarray(dataStart, dataStart + entry.compressedSize)
  if (entry.method === 0) return Buffer.from(data)
  if (entry.method === 8) return inflateRawSync(data)
  throw new ZipError(`${path}: compression method ${entry.method} is not read`)
}
