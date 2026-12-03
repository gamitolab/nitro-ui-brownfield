import { existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Debug symbols beside the artifact, outside the linked binary: dSYMs and unstripped .so files for native crashes,
 * source maps of main.hbc for JavaScript stack traces. The binaries inside the artifact are stripped; what
 * a crash report needs to be read is written next to it, under `<out>/symbols/`, and tied to each binary by an
 * identifier recorded in the manifest:
 *
 * - iOS: one dSYM per slice, tied by the Mach-O UUID (`strip` keeps it; `dwarfdump --uuid` reads it).
 * - Android: the unstripped `.so` of each ABI, tied by the GNU build id (AGP's strip keeps it; `llvm-readelf -n`).
 * - JS: the bytecode's source map, tied by the SHA-256 of `main.hbc` (and, through it, the framework fingerprint).
 *
 * The helpers here parse tool output; the packaging steps (ios.ts, android.ts) run the tools.
 */

/** Where the symbols of a platform go, relative to the output directory (and to a published version). */
export const SYMBOLS_DIRECTORY = 'symbols'

/** The Mach-O UUID of one architecture from `dwarfdump --uuid`: `UUID: 826A491D-… (arm64) /path`. */
export function parseMachOUuid(output: string, arch = 'arm64'): string {
  for (const line of output.split('\n')) {
    const match = /^UUID: ([0-9A-F-]{36}) \(([^)]+)\)/.exec(line.trim())
    if (match !== null && match[2] === arch) return match[1]!
  }
  throw new Error(`No ${arch} UUID in dwarfdump output: ${output.trim().slice(0, 200)}`)
}

/** The GNU build id from `llvm-readelf -n`: `Build ID: 3f1c…`. */
export function parseBuildId(output: string): string {
  const match = /Build ID: ([0-9a-f]+)/.exec(output)
  if (match === null) throw new Error(`No GNU build id in llvm-readelf output: ${output.trim().slice(0, 200)}`)
  return match[1]!
}

/** Whether `llvm-readelf -S` lists a `.debug_info` section. */
export function hasDebugInfo(sections: string): boolean {
  return /\s\.debug_info\s/.test(sections)
}

/**
 * Code and data bytes of object files from `llvm-size` output, debug sections excluded: the first two figures of each
 * row. Mach-O rows are `__TEXT __DATA __OBJC others dec hex [file]`, ELF (Berkeley) rows `text data bss dec hex file`.
 * The header and the totals row are skipped.
 */
export function parseCodeSize(output: string): number {
  let total = 0
  for (const line of output.split('\n')) {
    const fields = line.trim().split(/\s+/)
    if (fields.length < 2 || line.includes('(TOTALS)')) continue
    const [text, data] = fields.map(Number)
    if (!Number.isInteger(text) || !Number.isInteger(data)) continue
    total += text! + data!
  }
  return total
}

/** The NDK's host directory under toolchains/llvm/prebuilt: macOS ships one x86_64-named directory for both architectures. */
const NDK_HOSTS: Record<string, string> = { darwin: 'darwin-x86_64', linux: 'linux-x86_64', win32: 'windows-x86_64' }

/** The Android SDK: ANDROID_HOME, else where Android Studio installs it on this system. */
export function androidSdk(env: NodeJS.ProcessEnv = process.env, host: string = process.platform): string {
  if (env.ANDROID_HOME !== undefined) return env.ANDROID_HOME
  return join(env.HOME ?? '', host === 'darwin' ? 'Library/Android/sdk' : 'Android/Sdk')
}

/** The NDK's LLVM tools directory for a version, on this system (`host`, default process.platform). */
export function ndkTools(androidHome: string, ndk: string, host: string = process.platform): string {
  const tag = NDK_HOSTS[host]
  if (tag === undefined) throw new Error(`the Android NDK has no prebuilt tools for ${host}`)
  const directory = join(androidHome, 'ndk', ndk, 'toolchains/llvm/prebuilt', tag, 'bin')
  if (!existsSync(join(directory, 'llvm-readelf'))) throw new Error(`NDK ${ndk} has no llvm-readelf at ${directory}; install that NDK version`)
  return directory
}
