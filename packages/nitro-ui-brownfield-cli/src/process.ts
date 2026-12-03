import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { spawn } from 'node:child_process'
import { exited, spawnText } from './spawn'

export interface RunOptions {
  cwd?: string
  env?: Record<string, string | undefined>
  /** Append stdout and stderr to this file instead of returning them. */
  log?: string
}

/** Runs a command; on failure the error carries the last lines of its output. Returns stdout when not logged. */
export async function run(command: string[], options: RunOptions = {}): Promise<string> {
  const env = { ...process.env, ...options.env }
  if (options.log !== undefined) {
    await mkdir(dirname(options.log), { recursive: true })
    await appendFile(options.log, `\n$ ${command.join(' ')}\n`)
    const child = spawn(command[0]!, command.slice(1), { cwd: options.cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    const status = exited(child)
    const append = async (stream: NodeJS.ReadableStream) => {
      for await (const chunk of stream) await appendFile(options.log!, chunk as Uint8Array)
    }
    await Promise.all([append(child.stdout), append(child.stderr), status])
    const code = await status
    if (code !== 0) {
      const tail = (await readFile(options.log, 'utf8')).split('\n').slice(-25).join('\n')
      throw new Error(`${command[0]} exited with ${code} (log: ${options.log}):\n${tail}`)
    }
    return ''
  }
  const { stdout, stderr, status } = await spawnText(command, { cwd: options.cwd, env })
  if (status !== 0) throw new Error(`${command.join(' ')} exited with ${status}:\n${(stderr || stdout).trim().split('\n').slice(-25).join('\n')}`)
  return stdout
}

/** First line of a command's output, or "unknown" when the tool is absent. */
export async function versionOf(command: string[]): Promise<string> {
  try {
    return (await run(command)).trim().split('\n')[0] ?? 'unknown'
  } catch {
    return 'unknown'
  }
}
