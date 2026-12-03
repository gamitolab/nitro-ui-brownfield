// Builds the library's JavaScript and declarations into dist/ with tsc (tsconfig.build.json: no tests, no source
// maps), then rewrites relative specifiers to the emitted files (`./handlers` → `./handlers.js`), so dist/ is valid
// ESM for any resolver, not only for bundlers that guess extensions. The spec stays in src/specs: Nitro UI's CLI runs
// nitrogen on `*.nitro.ts` inside the installed package.
//
//   bun scripts/build.ts
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'

export const PACKAGE_ROOT = resolve(import.meta.dirname, '..')

const SPECIFIER = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]*)\2/g

/** Rewrites relative specifiers of an emitted file in `outDir` to the emitted .js files next to it. */
export function rewriteSpecifiers(code: string, file: string): string {
  return code.replace(SPECIFIER, (whole, head: string, quote: string, specifier: string) => {
    if (/\.(c|m)?js$/.test(specifier)) return whole
    const base = resolve(dirname(file), specifier)
    let target: string | undefined
    if (existsSync(`${base}.js`)) target = `${specifier}.js`
    else if (existsSync(join(base, 'index.js')) && statSync(base).isDirectory()) target = `${specifier}/index.js`
    if (target === undefined) throw new Error(`${file}: "${specifier}" has no emitted file`)
    return `${head}${quote}${target}${quote}`
  })
}

function filesUnder(directory: string): string[] {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
}

export function build(root = PACKAGE_ROOT): string[] {
  const outDir = join(root, 'dist')
  rmSync(outDir, { recursive: true, force: true })
  // typescript is a devDependency; resolved from the package so a hoisted install works too.
  const tsc = createRequire(join(root, 'package.json')).resolve('typescript/bin/tsc')
  const result = spawnSync(process.execPath, [tsc, '-p', join(root, 'tsconfig.build.json')], { cwd: root, encoding: 'utf8' })
  if (result.error !== undefined) throw new Error(`cannot run ${tsc}: ${result.error.message}`)
  if (result.status !== 0) throw new Error(`tsc failed:\n${result.stdout}${result.stderr}`)
  const files = filesUnder(outDir).sort()
  for (const file of files) {
    if (!/\.(js|d\.ts)$/.test(file)) continue
    writeFileSync(file, rewriteSpecifiers(readFileSync(file, 'utf8'), file))
  }
  return files.map((file) => relative(root, file))
}

/**
 * Copies the repository's NOTICE into the package directory, so the tarball carries it (`files` lists it). It is the
 * same file byte for byte: the attribution of the derived files, kept in one place. Not committed in the package.
 */
export function copyNotice(root = PACKAGE_ROOT): void {
  const source = join(root, '..', '..', 'NOTICE')
  if (!existsSync(source)) throw new Error(`${source} is missing: the package ships the repository's NOTICE`)
  copyFileSync(source, join(root, 'NOTICE'))
}

if (import.meta.main) {
  try {
    console.log(`built ${build().length} files into dist/`)
    copyNotice()
  } catch (error) {
    console.error(`build: ${(error as Error).message}`)
    process.exitCode = 1
  }
}
