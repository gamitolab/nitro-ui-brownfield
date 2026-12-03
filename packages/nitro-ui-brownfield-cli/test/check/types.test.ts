import { describe, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findTsc, parseTscOutput, runTypeCheck } from '../../src/check/types'

async function project(files: Record<string, string>): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'nuib-types-'))
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(directory, path, '..'), { recursive: true })
    await writeFile(join(directory, path), text)
  }
  return directory
}

const fakeTsc = (output: string, exit: number) => `#!/bin/sh\necho "$@" > "$(dirname "$0")/args"\nprintf '%s\\n' '${output}'\nexit ${exit}\n`

describe('type check output', () => {
  test('tsc diagnostics become file, line, column, code and message; continuation lines join the message', () => {
    const output = "src/a.ts(3,5): error TS2322: Type 'number' is not assignable to type 'string'.\nsrc/b.tsx(10,1): error TS2345: Argument mismatch.\n  Property 'x' is missing.\n"
    expect(parseTscOutput(output)).toEqual([
      { file: 'src/a.ts', line: 3, column: 5, code: 'TS2322', message: "Type 'number' is not assignable to type 'string'." },
      { file: 'src/b.tsx', line: 10, column: 1, code: 'TS2345', message: "Argument mismatch.\nProperty 'x' is missing." },
    ])
  })
})

describe('type check run', () => {
  test("runs the project's own tsc with --noEmit -p tsconfig.json; errors fail the check", async () => {
    const directory = await project({ 'tsconfig.json': '{}', 'node_modules/.bin/tsc': fakeTsc("src/a.ts(1,1): error TS1: Broken.", 2) })
    await chmod(join(directory, 'node_modules/.bin/tsc'), 0o755)
    expect(findTsc(directory)).toBe(join(directory, 'node_modules/.bin/tsc'))
    const result = await runTypeCheck(directory)
    expect(result.status).toBe('failed')
    expect(result.errors).toEqual([{ file: 'src/a.ts', line: 1, column: 1, code: 'TS1', message: 'Broken.' }])
    expect(await Bun.file(join(directory, 'node_modules/.bin/args')).text()).toBe('--noEmit -p tsconfig.json --pretty false\n')
  })

  test('a clean run passes', async () => {
    const directory = await project({ 'tsconfig.json': '{}', 'node_modules/.bin/tsc': fakeTsc('', 0) })
    await chmod(join(directory, 'node_modules/.bin/tsc'), 0o755)
    expect(await runTypeCheck(directory)).toMatchObject({ status: 'ok', errors: [] })
  })

  test('tsc is found in an enclosing node_modules (hoisted install)', async () => {
    const directory = await project({ 'node_modules/.bin/tsc': fakeTsc('', 0), 'app/tsconfig.json': '{}' })
    expect(findTsc(join(directory, 'app'))).toBe(join(directory, 'node_modules/.bin/tsc'))
  })

  test('a failing tsc without parseable diagnostics still fails, with its output', async () => {
    const directory = await project({ 'tsconfig.json': '{}', 'node_modules/.bin/tsc': fakeTsc('error TS5083: Cannot read file tsconfig.json.', 1) })
    await chmod(join(directory, 'node_modules/.bin/tsc'), 0o755)
    const result = await runTypeCheck(directory)
    expect(result.status).toBe('failed')
    expect(result.errors[0]!.message).toContain('TS5083')
  })

  test('no tsconfig.json: the type check is skipped and the report says so', async () => {
    const result = await runTypeCheck(await project({ 'package.json': '{}' }))
    expect(result.status).toBe('skipped')
    expect(result.note).toContain('no tsconfig.json')
  })

  test('a tsconfig.json without an installed TypeScript fails: the project asks for a check it cannot run', async () => {
    const result = await runTypeCheck(await project({ 'tsconfig.json': '{}' }), { tsc: undefined })
    expect(result.status).toBe('failed')
    expect(result.errors[0]!.message).toContain('no TypeScript compiler')
  })
})
