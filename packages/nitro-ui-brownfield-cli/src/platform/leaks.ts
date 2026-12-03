import { existsSync } from 'node:fs'
import { lstat, readdir, readFile, readlink } from 'node:fs/promises'
import { basename, join, relative } from 'node:path'
import { gunzipSync, inflateRawSync, inflateSync } from 'node:zlib'

/**
 * The release check for build-machine paths in packaged artifacts. Given files or directories (an `.aar`, a Maven
 * layout, an `.xcframework` or a zip of one, a `symbols` directory), it reads every file, opens what it can open
 * (zip, jar and AAR entries at any depth, gzip, SHF_COMPRESSED ELF sections) and searches the raw bytes, text and
 * binary alike, for:
 *
 * - `home-directory`: an absolute home path that names a user, `/Users/<name>` or `/home/<name>` (macOS's shared
 *   folder `Shared` under `/Users` is not one);
 * - `temporary-directory`: macOS per-user temporary directories, `/var/folders/` (and so `/private/var/folders/`);
 * - `windows-home`: `C:\Users\` (either slash, any drive letter);
 * - `forbidden`: each extra substring the caller gives (the repository folder name, the user name), case-insensitive;
 * - `unreadable`: content it found but could not open (an encrypted or unknown zip method, a broken archive), so a
 *   container it cannot see into fails the check instead of passing it.
 *
 * Searching raw bytes is a superset of `strings`: every printable run is in the bytes, and a match is reported with its
 * byte offset inside the innermost entry and the printable run around it. Everything is read in memory; nothing is
 * unpacked to disk and no external tool runs, so the check works where `unzip` or `strings` are missing.
 *
 * Not covered: zstd-compressed ELF sections and compressed Mach-O sections (reported as `unreadable` for ELF; Apple
 * toolchains do not compress dSYM sections), UTF-16 text, and archive formats other than zip and gzip (a tar is
 * searched as raw bytes, which covers its uncompressed members).
 */
export interface LeakFinding {
  /** The scanned path relative to the input, with `!/` before each archive entry or ELF section. */
  file: string
  offset: number
  rule: 'home-directory' | 'temporary-directory' | 'windows-home' | 'forbidden' | 'unreadable'
  /** The bytes the rule matched. */
  match: string
  /** The printable run around the match (capped), or the reason for `unreadable`. */
  text: string
}

export interface LeakScanResult {
  findings: LeakFinding[]
  /** Files read from disk. */
  files: number
  /** Archive entries and compressed sections opened inside them. */
  entries: number
  bytes: number
}

/** The environment variable with extra forbidden substrings, comma or newline separated. */
export const LEAK_FORBID_ENV = 'ARTIFACT_LEAK_FORBID'

export function forbiddenFromEnvironment(env: Record<string, string | undefined> = process.env): string[] {
  return (env[LEAK_FORBID_ENV] ?? '')
    .split(/[,\n]/)
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
}

const BUILTIN: { rule: LeakFinding['rule']; pattern: RegExp }[] = [
  { rule: 'home-directory', pattern: /(?<![A-Za-z0-9._~-])\/(?:Users|home)\/(?!Shared(?:\/|[^A-Za-z0-9._-]|$))[A-Za-z0-9._-]+/g },
  { rule: 'temporary-directory', pattern: /(?:\/private)?\/var\/folders\//g },
  { rule: 'windows-home', pattern: /(?<![A-Za-z0-9])[A-Za-z]:[\\/]{1,2}Users[\\/]{1,2}/gi },
]

const MAX_DEPTH = 8
const RUN_BEFORE = 80
const RUN_AFTER = 160

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isPrintable(byte: number): boolean {
  return byte >= 0x20 && byte < 0x7f
}

/** The printable run that contains [start, end), capped on both sides. */
function printableRun(data: Buffer, start: number, end: number): string {
  let from = start
  while (from > 0 && start - from < RUN_BEFORE && isPrintable(data[from - 1]!)) from--
  let to = end
  while (to < data.length && to - end < RUN_AFTER && isPrintable(data[to]!)) to++
  return data.subarray(from, to).toString('latin1')
}

interface Context {
  forbid: RegExp | undefined
  result: LeakScanResult
}

/** Scans one buffer, and what it contains, for build-machine paths. */
export function scanBuffer(name: string, data: Buffer, forbid: string[]): LeakFinding[] {
  const context: Context = { forbid: forbidPattern(forbid), result: { findings: [], files: 0, entries: 0, bytes: 0 } }
  scan(name, data, context, 0)
  return context.result.findings
}

function forbidPattern(forbid: string[]): RegExp | undefined {
  const values = forbid.filter((value) => value.length > 0)
  return values.length === 0 ? undefined : new RegExp(values.map(escape).join('|'), 'gi')
}

function scan(name: string, data: Buffer, context: Context, depth: number) {
  if (depth === 0) {
    context.result.files++
    context.result.bytes += data.length
  } else context.result.entries++
  const findings = context.result.findings
  const text = data.toString('latin1')
  const patterns = [...BUILTIN, ...(context.forbid === undefined ? [] : [{ rule: 'forbidden' as const, pattern: context.forbid }])]
  for (const { rule, pattern } of patterns) {
    pattern.lastIndex = 0
    for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
      findings.push({ file: name, offset: match.index, rule, match: match[0], text: printableRun(data, match.index, match.index + match[0].length) })
      if (match[0].length === 0) pattern.lastIndex++
    }
  }
  if (depth >= MAX_DEPTH) return
  const unreadable = (reason: string) => findings.push({ file: name, offset: 0, rule: 'unreadable', match: '', text: reason })
  try {
    if (isZip(data)) {
      for (const entry of readZip(data)) {
        if (entry.error !== undefined) unreadable(`${entry.name}: ${entry.error}`)
        else scan(`${name}!/${entry.name}`, entry.data!, context, depth + 1)
      }
    } else if (data.length > 2 && data[0] === 0x1f && data[1] === 0x8b) {
      scan(`${name}!/`, gunzipSync(data), context, depth + 1)
    } else if (isElf64(data)) {
      for (const section of compressedSections(data)) {
        if (section.error !== undefined) unreadable(`${section.name}: ${section.error}`)
        else scan(`${name}!/${section.name}`, section.data!, context, depth + 1)
      }
    }
  } catch (error) {
    unreadable((error as Error).message)
  }
}

function isZip(data: Buffer): boolean {
  return data.length >= 22 && data[0] === 0x50 && data[1] === 0x4b && ((data[2] === 3 && data[3] === 4) || (data[2] === 5 && data[3] === 6))
}

interface Entry {
  name: string
  data?: Buffer
  error?: string
}

/** The entries of a zip from its central directory (zip64 sizes and offsets included); directories are skipped. */
export function readZip(data: Buffer): Entry[] {
  const minimum = Math.max(0, data.length - 22 - 0xffff)
  let end = -1
  for (let index = data.length - 22; index >= minimum; index--) {
    if (data.readUInt32LE(index) === 0x06054b50) {
      end = index
      break
    }
  }
  if (end < 0) throw new Error('zip: no end of central directory')
  let count = data.readUInt16LE(end + 10)
  let directory = data.readUInt32LE(end + 16)
  if ((count === 0xffff || directory === 0xffffffff) && end >= 20 && data.readUInt32LE(end - 20) === 0x07064b50) {
    const record = Number(data.readBigUInt64LE(end - 12))
    if (data.readUInt32LE(record) !== 0x06064b50) throw new Error('zip: broken zip64 end record')
    count = Number(data.readBigUInt64LE(record + 32))
    directory = Number(data.readBigUInt64LE(record + 48))
  }
  const entries: Entry[] = []
  let at = directory
  for (let index = 0; index < count; index++) {
    if (data.readUInt32LE(at) !== 0x02014b50) throw new Error(`zip: broken central directory at ${at}`)
    const flags = data.readUInt16LE(at + 8)
    const method = data.readUInt16LE(at + 10)
    let compressed = data.readUInt32LE(at + 20)
    const size = data.readUInt32LE(at + 24)
    const nameLength = data.readUInt16LE(at + 28)
    const extraLength = data.readUInt16LE(at + 30)
    const commentLength = data.readUInt16LE(at + 32)
    let local = data.readUInt32LE(at + 42)
    const name = data.subarray(at + 46, at + 46 + nameLength).toString('utf8')
    // Zip64 extra field: the 64-bit values follow, in this order, for each 32-bit field that is saturated.
    let extra = at + 46 + nameLength
    const extraEnd = extra + extraLength
    while (extra + 4 <= extraEnd) {
      const id = data.readUInt16LE(extra)
      const length = data.readUInt16LE(extra + 2)
      if (id === 0x0001) {
        let field = extra + 4
        if (size === 0xffffffff) field += 8
        if (compressed === 0xffffffff) (compressed = Number(data.readBigUInt64LE(field)), (field += 8))
        if (local === 0xffffffff) local = Number(data.readBigUInt64LE(field))
      }
      extra += 4 + length
    }
    at = extraEnd + commentLength
    if (name.endsWith('/')) continue
    if (flags & 1) {
      entries.push({ name, error: 'encrypted entry' })
      continue
    }
    if (data.readUInt32LE(local) !== 0x04034b50) {
      entries.push({ name, error: 'no local header' })
      continue
    }
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28)
    const raw = data.subarray(start, start + compressed)
    try {
      if (method === 0) entries.push({ name, data: raw })
      else if (method === 8) entries.push({ name, data: inflateRawSync(raw) })
      else entries.push({ name, error: `compression method ${method}` })
    } catch (error) {
      entries.push({ name, error: (error as Error).message })
    }
  }
  return entries
}

function isElf64(data: Buffer): boolean {
  return data.length >= 64 && data[0] === 0x7f && data[1] === 0x45 && data[2] === 0x4c && data[3] === 0x46 && data[4] === 2 && data[5] === 1
}

/** The SHF_COMPRESSED sections of a little-endian ELF64, decompressed (their raw bytes hide their strings). */
function compressedSections(data: Buffer): Entry[] {
  const table = Number(data.readBigUInt64LE(40))
  const entrySize = data.readUInt16LE(58)
  const count = data.readUInt16LE(60)
  const namesIndex = data.readUInt16LE(62)
  if (table === 0 || count === 0 || entrySize < 64 || table + count * entrySize > data.length) return []
  const header = (index: number) => table + index * entrySize
  const namesOffset = Number(data.readBigUInt64LE(header(namesIndex) + 24))
  const sectionName = (offset: number) => {
    const start = namesOffset + offset
    const end = data.indexOf(0, start)
    return data.subarray(start, end < 0 ? start : end).toString('latin1') || `section-${offset}`
  }
  const sections: Entry[] = []
  for (let index = 0; index < count; index++) {
    const at = header(index)
    const flags = data.readBigUInt64LE(at + 8)
    if ((flags & 0x800n) === 0n) continue
    const name = sectionName(data.readUInt32LE(at))
    const offset = Number(data.readBigUInt64LE(at + 24))
    const size = Number(data.readBigUInt64LE(at + 32))
    const type = data.readUInt32LE(offset)
    const payload = data.subarray(offset + 24, offset + size)
    try {
      if (type === 1) sections.push({ name, data: inflateSync(payload) })
      else sections.push({ name, error: `ELF compression type ${type}` })
    } catch (error) {
      sections.push({ name, error: (error as Error).message })
    }
  }
  return sections
}

/**
 * Scans files and directories. Paths in findings are relative to each input's parent, so a scan of `<out>/symbols`
 * reports `symbols/android/...`. Symbolic links are not followed; their target text is checked.
 */
export async function scanForLeaks(inputs: string[], options: { forbid?: string[] } = {}): Promise<LeakScanResult> {
  const context: Context = { forbid: forbidPattern(options.forbid ?? []), result: { findings: [], files: 0, entries: 0, bytes: 0 } }
  for (const input of inputs) {
    const base = join(input, '..')
    await walk(input, base, context)
  }
  return context.result
}

async function walk(path: string, base: string, context: Context) {
  const info = await lstat(path)
  const name = relative(base, path) || basename(path)
  if (info.isSymbolicLink()) {
    scan(`${name} -> (link target)`, Buffer.from(await readlink(path)), context, MAX_DEPTH)
    context.result.entries--
  } else if (info.isDirectory()) {
    for (const entry of (await readdir(path)).sort()) await walk(join(path, entry), base, context)
  } else if (info.isFile()) {
    scan(name, await readFile(path), context, 0)
  }
}

/** A human-readable report: per file the count and at most `perFile` findings (offset in hex), then the totals. */
export function formatLeakReport(result: LeakScanResult, perFile = 20): string {
  const scanned = `${result.files} files and ${result.entries} archive entries`
  if (result.findings.length === 0) return `no build-machine path in ${scanned} (${result.bytes} bytes)`
  const byFile = new Map<string, LeakFinding[]>()
  for (const finding of result.findings) byFile.set(finding.file, [...(byFile.get(finding.file) ?? []), finding])
  const lines: string[] = []
  for (const [file, findings] of byFile) {
    lines.push(`${file}: ${findings.length} finding${findings.length === 1 ? '' : 's'}`)
    for (const finding of findings.slice(0, perFile)) lines.push(`  0x${finding.offset.toString(16)} ${finding.rule} ${finding.text}`)
    if (findings.length > perFile) lines.push(`  ... ${findings.length - perFile} more in this file`)
  }
  lines.push(`${result.findings.length} findings in ${byFile.size} files or entries (${scanned} scanned)`)
  return lines.join('\n')
}

/**
 * What `nuib package` forbids besides the built-in rules: the project directory, the workspace root and the home
 * directory as absolute paths (they catch a build machine whose paths the built-in rules do not know, such as
 * `/opt/build`), and ARTIFACT_LEAK_FORBID. A path of one segment (`/root`, `/work`) is left out: as a substring it
 * matches unrelated text.
 */
export function leakForbidList(input: { project: string; workspace: string; home: string; env?: Record<string, string | undefined> }): string[] {
  const paths = [input.project, input.workspace, input.home].filter((path) => path.startsWith('/') && path.split('/').filter(Boolean).length >= 2)
  return [...new Set([...paths, ...forbiddenFromEnvironment(input.env ?? process.env)])]
}

/**
 * The last step of each platform in `nuib package`: scans its staged output (the artifact and `symbols/`) before it is
 * moved into place. The release variant fails on any finding, so a leaking artifact never reaches `<out>`; the dev
 * variant, which is never published, logs the findings and goes on.
 */
export async function checkPackagedArtifacts(options: { platform: string; staged: string; out: string; variant: 'release' | 'dev'; forbid: string[]; log: (line: string) => void }) {
  const { platform, staged, out, variant, forbid, log } = options
  if (!existsSync(staged)) {
    log(`${platform}: leak check: nothing was written`)
    return
  }
  const inputs = (await readdir(staged)).sort().map((name) => join(staged, name))
  const scanned = await scanForLeaks(inputs, { forbid })
  const report = formatLeakReport(scanned)
  if (scanned.findings.length === 0) {
    log(`${platform}: leak check: ${report}`)
    return
  }
  if (variant === 'dev') {
    log(`${platform}: warning: the dev artifacts carry build-machine paths (the release variant fails on this):`)
    for (const line of report.split('\n')) log(`  ${line}`)
    return
  }
  throw new Error(`${platform}: the packaged artifacts carry build-machine paths; nothing was published to ${out}.\n${report}`)
}

/**
 * Whether an unstripped library goes beside the artifact under `symbols/`. A library whose findings include this
 * machine (a `forbidden` entry: its home, workspace or ARTIFACT_LEAK_FORBID) is published anyway, so the release check
 * fails on it rather than hiding a regression of the prefix maps. One whose findings name only other machines is a
 * prebuilt built elsewhere (fbjni's DWARF names its CI's checkout) that no flag of ours can clean: it is withheld.
 */
export function symbolsPolicy(name: string, data: Buffer, forbid: string[]): { publish: boolean; findings: LeakFinding[] } {
  const findings = scanBuffer(name, data, forbid)
  return { publish: findings.length === 0 || findings.some((finding) => finding.rule === 'forbidden'), findings }
}
