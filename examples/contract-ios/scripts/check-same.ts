/**
 * The two example apps share one React project: `examples/contract-android/src` is a copy of
 * `examples/contract-ios/src` (generated files excepted), so each app is a complete Nitro UI project of its own.
 * This check fails when the copies differ.
 *
 *   bun examples/contract-ios/scripts/check-same.ts
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

function files(root: string, dir = root, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (name !== 'generated') files(root, path, out)
    } else out.push(relative(root, path))
  }
  return out.sort()
}

export function differences(a: string, b: string): string[] {
  const left = files(a)
  const right = files(b)
  const problems: string[] = []
  for (const file of new Set([...left, ...right])) {
    if (!left.includes(file)) problems.push(`only in ${b}: ${file}`)
    else if (!right.includes(file)) problems.push(`only in ${a}: ${file}`)
    else if (readFileSync(join(a, file), 'utf8') !== readFileSync(join(b, file), 'utf8')) problems.push(`differs: ${file}`)
  }
  return problems
}

if (import.meta.main) {
  const apps = join(import.meta.dir, '..', '..')
  const problems = differences(join(apps, 'contract-ios', 'src'), join(apps, 'contract-android', 'src'))
  for (const problem of problems) console.log(problem)
  console.log(`check-same: ${problems.length === 0 ? 'OK' : `${problems.length} difference(s)`}`)
  process.exit(problems.length === 0 ? 0 : 1)
}
