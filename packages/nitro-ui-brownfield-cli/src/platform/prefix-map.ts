import { realpath } from 'node:fs/promises'
import { resolve } from 'node:path'

/**
 * Path prefix maps for the native packaging builds. Compilers write source and build paths into what they emit:
 * `__FILE__` in assertions, DWARF (compilation directory, file and include names), Swift `#file` and the paths of
 * imported modules. A published binary or its symbols must not name the build machine, so every compile of
 * `nuib package` rewrites two prefixes: the home directory becomes `~` (the NDK, Gradle's caches) and the workspace
 * (the repository, or the project with its node_modules) becomes `.`. Each is mapped in every spelling a compiler may
 * see: as given and as its real path (macOS `/var` is `/private/var`; node_modules links).
 *
 * Clang and swiftc apply the LAST matching map, so the general prefix (home) comes first and the workspace, inside it,
 * after.
 */
export interface PrefixMap {
  from: string
  to: string
}

/** Part of both engine keys: a cache compiled with another scheme (or none) is not reused. */
export const PATH_MAP_VERSION = '1'

export async function pathPrefixMaps(input: { workspace: string; home: string }): Promise<PrefixMap[]> {
  const maps: PrefixMap[] = []
  const add = (from: string, to: string) => {
    if (from === '/' || from === '' || maps.some((map) => map.from === from)) return
    maps.push({ from, to })
  }
  for (const [path, to] of [
    [input.home, '~'],
    [input.workspace, '.'],
  ] as const) {
    const given = resolve(path)
    add(given, to)
    add(await realpath(given).catch(() => given), to)
  }
  return maps
}

export function clangPrefixMapFlags(maps: PrefixMap[]): string[] {
  return maps.map((map) => `-ffile-prefix-map=${map.from}=${map.to}`)
}

/** The value of the packaging build's `brownfieldPrefixMap` Gradle property: JSON pairs, in order. */
export function gradlePrefixMapProperty(maps: PrefixMap[]): string {
  return JSON.stringify(maps.map((map) => [map.from, map.to]))
}

/** A word of an xcodebuild setting value: quoted when it has a space. */
function word(text: string): string {
  return /\s/.test(text) ? `"${text}"` : text
}

/**
 * The xcodebuild settings: the clang maps for C, Objective-C and C++ (OTHER_CPLUSPLUSFLAGS inherits OTHER_CFLAGS), the
 * same maps for Swift, and `ConciseMagicFile`, which makes `#file` (and so the file `fatalError` and `precondition`
 * print) `Module/File.swift` instead of the absolute path: swiftc's maps do not rewrite that literal.
 */
export function xcodePrefixMapSettings(maps: PrefixMap[]): string[] {
  return [
    `OTHER_CFLAGS=$(inherited) ${clangPrefixMapFlags(maps).map(word).join(' ')}`,
    `OTHER_SWIFT_FLAGS=$(inherited) -enable-upcoming-feature ConciseMagicFile ${maps.map((map) => `-file-prefix-map ${word(`${map.from}=${map.to}`)}`).join(' ')}`,
  ]
}
