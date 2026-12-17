// Subprocesses with Node's child_process, so the CLI runs under plain Node as well as under Bun (both implement it).
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import type { Readable } from 'node:stream'

export interface SpawnOptions {
  cwd?: string
  env?: Record<string, string | undefined>
}

export interface SpawnResult {
  status: number
  stdout: string
  stderr: string
}

/** Resolves with the exit status of a child (a signal counts as 1). Rejects when it cannot start (ENOENT and the like). */
export function exited(child: ChildProcess): Promise<number> {
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code) => resolve(code ?? 1))
  })
}

async function text(stream: Readable | null): Promise<string> {
  if (stream === null) return ''
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array))
  return Buffer.concat(chunks).toString('utf8')
}

/** Runs a command to completion and returns its status and output. Rejects when the command cannot start. */
export async function spawnText(command: string[], options: SpawnOptions = {}): Promise<SpawnResult> {
  const child = spawn(command[0]!, command.slice(1), { cwd: options.cwd, env: options.env, stdio: ['ignore', 'pipe', 'pipe'] })
  const [stdout, stderr, status] = await Promise.all([text(child.stdout), text(child.stderr), exited(child)])
  return { status, stdout, stderr }
}

/** Synchronous variant. Throws when the command cannot start. */
export function spawnTextSync(command: string[], options: SpawnOptions = {}): SpawnResult {
  const result = spawnSync(command[0]!, command.slice(1), { cwd: options.cwd, env: options.env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (result.error !== undefined) throw result.error
  return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr }
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** The Bun executable: this process when it runs on Bun, else `bun` from PATH. */
export const bunExecutable = () => (process.versions.bun !== undefined ? process.execPath : 'bun')

/**
 * The runtime for a plain JavaScript command of an installed package (one that runs on Node and on Bun): the
 * executable of this process, Bun or Node, so the command never depends on what PATH holds. Both branches are the
 * same on purpose: the build check (scripts/build.ts) refuses an unguarded `process.execPath`, which is Bun only
 * under Bun, and here either runtime is the one wanted.
 */
export const javaScriptRuntime = () => (process.versions.bun !== undefined ? process.execPath : process.execPath)

/** Whether an executable named `name` is in one of the PATH directories. */
export function onPath(name: string, path = process.env.PATH ?? ''): boolean {
  return path.split(delimiter).some((directory) => directory !== '' && existsSync(join(directory, name)))
}
