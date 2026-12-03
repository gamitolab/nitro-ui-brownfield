#!/usr/bin/env bun
// Builds manifest.json for a Nitro UI patch set. For the block that makes the patches, not for app users.
//   bun src/patches/build-manifest.ts --patches <dir> --pristine <dir> --patched <dir> --label "Nitro UI 0.3.0" [--out <file>]
import { join, resolve } from 'node:path'
import { buildManifest, writeManifest } from './manifest'

export const usage = `bun src/patches/build-manifest.ts --patches <dir> --pristine <dir> --patched <dir> --label <text> [--out <file>]
                                  [--tarballs <dir>]

  --patches   directory of patch files named <package>@<version>.patch (a scoped name writes "/" as "+"), each made
              with git diff --src-prefix=a/ --dst-prefix=b/ against the unpacked npm tarball
  --pristine  directory with the unpacked npm tarball of every patched package at <dir>/<package>/
  --patched   the same layout with the patched trees
  --label     how messages name the patch set, for example "Nitro UI 0.3.0"
  --out       where to write the manifest (default: <patches>/manifest.json)
  --tarballs  directory of the npm tarballs, named as npm pack names them (<package>-<version>.tgz, a scoped name
              without "@" and with "/" as "-"); each must unpack to the pristine tree, and its sha256, sha1 and
              integrity are recorded so verify can name them

Checks, per patch, that the pristine tree plus the patch (git apply) is exactly the patched tree.`

export async function buildManifestCommand(args: string[], print: (line: string) => void = console.log): Promise<number> {
  const options: Record<string, string> = {}
  for (let index = 0; index < args.length; index++) {
    const argument = args[index]!
    if (argument === '-h' || argument === '--help') {
      print(usage)
      return 0
    }
    if (!['--patches', '--pristine', '--patched', '--label', '--out', '--tarballs'].includes(argument)) {
      print(`build-manifest: unknown option "${argument}"\n\n${usage}`)
      return 2
    }
    const value = args[++index]
    if (value === undefined) {
      print(`build-manifest: ${argument} needs a value`)
      return 2
    }
    options[argument.slice(2)] = value
  }
  for (const required of ['patches', 'pristine', 'patched', 'label']) {
    if (options[required] === undefined) {
      print(`build-manifest: --${required} is required\n\n${usage}`)
      return 2
    }
  }
  try {
    const manifest = await buildManifest({
      patches: resolve(options.patches!),
      pristine: resolve(options.pristine!),
      patched: resolve(options.patched!),
      label: options.label!,
      ...(options.tarballs === undefined ? {} : { tarballs: resolve(options.tarballs) }),
    })
    const out = resolve(options.out ?? join(options.patches!, 'manifest.json'))
    await writeManifest(out, manifest)
    print(`manifest written: ${out} (${manifest.patches.length} patches: ${manifest.patches.map((p) => `${p.name}@${p.version}`).join(', ')})`)
    return 0
  } catch (error) {
    print(`build-manifest: ${(error as Error).message}`)
    return 1
  }
}

if (import.meta.main) process.exitCode = await buildManifestCommand(process.argv.slice(2))
