import { join, relative, resolve } from 'node:path'
import { DEFAULT_DEV_PORT, type Platform, readBrownfieldConfig } from '../config'
import { type HostTools, hostTools } from '../host'
import { readLinks, removeLink } from '../links'
import { type LinkRecord, platformTools } from '../platform'
import { packageDirectory } from '../project'
import { devServerUrl } from '../variant'
import { openViewer, viewerPlatform } from '../viewer'
import { type LinkOptions, linkCommand } from './link'
import { spawn, spawnSync } from 'node:child_process'
import { macOSRefusal } from '../runtime'
import { bunExecutable, exited, sleep } from '../spawn'

export const usage = `nuib dev [ios|android] [options]

  nuib dev                 start the React project's dev server (the current directory, or --project) and nothing else
  nuib dev ios             open the host app (brownfield.hosts.ios) on the booted simulator with the project live in it
  nuib dev android         the same on the connected emulator (brownfield.hosts.android)
  nuib dev ios --viewer    open the viewer app instead of the host (also with android; docs/viewer.md)

nuib dev ios and nuib dev android do, in this order: pick the device and check the host (its path, the iOS scheme, the
Android wrapper), so nothing is built when one is wrong; package the dev variant (the caches skip what did not change),
point the host at it (as nuib link --dev), build the host and install it unless the same build is installed, forward
the port (Android: adb reverse), start the dev server unless one already answers on the port, and launch the app.
The app loads from the dev server and shows its embedded content when the server does not answer. q or Ctrl-C in
the terminal stops the server and points the host back at its published dependency (as nuib unlink); so does a crash
of the command. A link left by a nuib dev that was killed is repaired by the next nuib dev.

First run: boot a simulator or start an emulator; a host that declares the artifact by a local path that does not
exist yet needs nuib package --platform ios once. After q, the installed app keeps the dev build: opened without a
server it shows its embedded content and a notice. README, "First run and common cases".

Configuration, in the brownfield key of package.json:
  "dev": { "port": 8081 }                                  the dev server port (default 8081)
  "hosts": { "ios": "../ios-app", "android": "../android-app" }
                                                           the native apps, relative to the React project; iOS may
                                                           be {"path", "scheme", "configuration"}, Android
                                                           {"path", "module"}

Options:
  --viewer                    with ios or android: open the viewer instead of the host
  --device <udid|name|serial> the simulator or emulator, when several are running
  --port <n>                  the dev server port (default: dev.port, else 8081)
  --project <dir>             the React project (default: the current directory)
  -h, --help                  this text

Advanced (another port or machine, a physical device, an unpublished release build): nuib link, nuib unlink and the
pairing file, in docs/advanced.md.`

export interface DevOptions {
  project: string
  /** ios or android: open the host app (or the viewer with `viewer`). Absent: the dev server only. */
  platform?: Platform
  /** --port; absent: `dev.port`, else 8081. */
  port?: number
  /** --viewer: the viewer app instead of the host (opt-in). */
  viewer: boolean
  /** --device: the simulator or emulator. */
  device?: string
}

const REMOVED_PAIRING = ['--attach', '--unpair', '--no-server', '--app', '--url']

export function parseDevArguments(args: string[], cwd: string): DevOptions | 'help' {
  const options: DevOptions = { project: cwd, viewer: false }
  const platforms: string[] = []
  for (let index = 0; index < args.length; index++) {
    const argument = args[index]!
    const value = () => {
      const next = args[++index]
      if (next === undefined || next.startsWith('--')) throw new Error(`${argument} needs a value`)
      return next
    }
    if (REMOVED_PAIRING.includes(argument)) {
      throw new Error(
        `${argument} was removed: nuib dev ios and nuib dev android build, link, install and open the host app with the dev server; to point an app at another server, see docs/advanced.md`,
      )
    }
    switch (argument) {
      case '-h':
      case '--help':
        return 'help'
      case '--no-viewer':
        throw new Error('--no-viewer was removed: nuib dev starts the dev server only; the viewer is opt-in (nuib dev ios --viewer)')
      case '--platform':
        throw new Error('--platform was removed: name the platform, nuib dev ios or nuib dev android (add --viewer for the viewer)')
      case '--viewer':
        options.viewer = true
        break
      case '--port': {
        const text = value()
        const port = Number(text)
        if (!/^\d+$/.test(text) || port < 1 || port > 65535) throw new Error(`--port must be a TCP port, got "${text}"`)
        options.port = port
        break
      }
      case '--device':
      case '--viewer-device': // the earlier name of the viewer's device option
        options.device = value()
        break
      case '--project':
        options.project = resolve(cwd, value())
        break
      default:
        if (argument.startsWith('-')) throw new Error(`Unknown option "${argument}". Run nuib dev --help.`)
        if (argument !== 'ios' && argument !== 'android') throw new Error(`nuib dev takes ios or android, got "${argument}"`)
        platforms.push(argument)
    }
  }
  if (platforms.length > 1) throw new Error(`nuib dev takes one platform, got ${platforms.map((platform) => `"${platform}"`).join(' and ')}`)
  if (platforms.length === 1) options.platform = platforms[0] as Platform
  if (options.viewer && options.platform === undefined) throw new Error('--viewer needs a platform: nuib dev ios --viewer or nuib dev android --viewer')
  if (options.device !== undefined && options.platform === undefined) {
    throw new Error('--device needs a platform: nuib dev ios --device <udid|name> or nuib dev android --device <serial>')
  }
  return options
}

/** The dev server nuib dev started: nitro-ui's `start`, in the foreground of this terminal. */
export interface DevServer {
  pid: number
  /** Resolves with the exit code when the server ends (`q` in its terminal, a signal, a crash). */
  exited: Promise<number>
  /** Stops the server and its children. */
  stop(): void
}

/** Everything `devCommand` does outside itself; tests replace these. */
export interface DevDependencies {
  log: (line: string) => void
  serverAnswers: (url: string) => Promise<boolean>
  /** `opening`: the platform whose app this command opens next (the server's first line says so). */
  startServer: (project: string, port: number, opening?: Platform) => DevServer
  /** `nuib link --dev` for the host (packages the dev variant first). */
  link: (options: LinkOptions) => Promise<LinkRecord>
  /** Undoes one link on disk (the record is removed by devCommand). */
  unlink: (record: LinkRecord) => Promise<void>
  host: (platform: Platform) => HostTools
  openViewer: (platform: Platform, options: { project: string; url: string; device?: string }) => Promise<void>
  /** Registers `handler` for SIGINT, SIGTERM and SIGHUP; returns the function that removes it. */
  onStop: (handler: (signal: NodeJS.Signals) => Promise<void>) => () => void
  exit: (code: number) => void
  /**
   * The system the real host and viewer tools run on, checked against iOS's need for macOS. Absent when a test's
   * stand-in tools replace them (host or openViewer given without it): stand-ins run anywhere.
   */
  system?: string
}

/** True when a dev server answers at `url` (it serves the dev client). */
export async function serverAnswers(url: string): Promise<boolean> {
  try {
    const response = await fetch(`${url}/client.js`, { signal: AbortSignal.timeout(1500) })
    await response.arrayBuffer()
    return response.ok
  } catch {
    return false
  }
}

function defaultDependencies(log: (line: string) => void): DevDependencies {
  return {
    log,
    serverAnswers,
    startServer: startDevServer,
    link: (options) => linkCommand(options, log),
    unlink: (record) => platformTools(record.platform).unlink(record, log),
    host: hostTools,
    openViewer: async (platform, options) => {
      const viewer = viewerPlatform(platform)
      if (viewer === undefined) throw new Error(`the viewer is not implemented for ${platform}`)
      await openViewer(viewer, { ...options, log })
    },
    onStop: (handler) => {
      const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP']
      const listener = (signal: NodeJS.Signals) => void handler(signal)
      for (const signal of signals) process.on(signal, listener)
      return () => {
        for (const signal of signals) process.off(signal, listener)
      }
    },
    exit: (code) => process.exit(code),
    system: process.platform,
  }
}

const EXIT_CODES: Partial<Record<NodeJS.Signals, number>> = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 }

export async function devCommand(options: DevOptions, dependencies: Partial<DevDependencies> = {}): Promise<number> {
  const deps: DevDependencies = { ...defaultDependencies(dependencies.log ?? console.log), ...dependencies }
  if (!('system' in dependencies) && (dependencies.host !== undefined || dependencies.openViewer !== undefined)) delete deps.system
  /** The machine refusal, checked after the refusals about the project and before the first iOS work. */
  const requireMacOS = (platform: Platform, viewer: boolean) => {
    if (deps.system === undefined) return
    const suffix = viewer ? ' --viewer' : ''
    const refusal = macOSRefusal(`nuib dev ${platform}${suffix}`, [platform], `nuib dev (the dev server) and nuib dev android${suffix}`, deps.system)
    if (refusal !== undefined) throw new Error(refusal)
  }
  const { log } = deps
  const config = await readBrownfieldConfig(options.project, [])
  await repairLeftLinks(options.project, deps)
  const port = options.port ?? config.dev?.port ?? DEFAULT_DEV_PORT
  const url = devServerUrl(port)
  const file = join(options.project, 'package.json')

  // The host app: everything that must be undone when the command ends, however it ends.
  let server: DevServer | undefined
  let link: LinkRecord | undefined
  let cleaned: Promise<void> | undefined
  const cleanup = () => {
    cleaned ??= (async () => {
      server?.stop()
      if (link !== undefined) {
        const record = link
        link = undefined
        await deps.unlink(record)
        await removeLink(options.project, record)
        log(`nuib dev: ${record.target} points at its published dependency again`)
      }
    })()
    return cleaned
  }
  // The server's exit code once it ended by itself (q); cleanup then has no server to stop.
  const serverEnd = async (running: DevServer) => {
    const code = await running.exited
    if (server === running) server = undefined
    return code
  }
  const removeStop = deps.onStop(async (signal) => {
    log(`nuib dev: stopping (${signal})`)
    await cleanup()
    deps.exit(EXIT_CODES[signal] ?? 1)
  })

  try {
    if (options.platform !== undefined && !options.viewer) {
      const platform = options.platform
      const host = config.hosts?.[platform]
      if (host === undefined) {
        throw new Error(
          `nuib dev ${platform} needs the native app: add "hosts": {"${platform}": "<path of the app's project, relative to this project>"} to the brownfield key in ${file} (or open the viewer: nuib dev ${platform} --viewer)`,
        )
      }
      requireMacOS(platform, false)
      const tools = deps.host(platform)
      const device = await tools.pickDevice(options.device)
      // Everything that can stop the command is checked before the dev package is built (minutes on a cold cache).
      const plan = await tools.prepare({ project: options.project, name: config.name, ...(config.android === undefined ? {} : { android: config.android }), host, log })
      const target = resolve(options.project, host.path)
      log(`nuib dev: ${platform} host ${relative(options.project, target) || '.'} on ${device.name}, dev server ${url}`)
      link = await deps.link({
        project: options.project,
        target,
        variant: 'dev',
        platform,
        unlink: false,
        iosSlices: ['simulator'],
        owner: process.pid,
        devServerUrl: url,
      })
      const build = await tools.build({ project: options.project, name: config.name, host, plan, device, log })
      await tools.install({ ...build, project: options.project, device, log })
      await tools.forward({ device, port, log })
      server = await ensureServer(options.project, port, url, deps, platform)
      await tools.launch({ device, appId: build.appId, log })
      if (server === undefined) {
        log(`nuib dev: ${build.appId} is running with the dev server at ${url}`)
        return 0
      }
      log(`nuib dev: ${build.appId} is running on ${device.name} with the project live in it. q or Ctrl-C stops the server and points the host back at its published dependency.`)
      return await serverEnd(server)
    }

    if (options.platform !== undefined) requireMacOS(options.platform, true)
    server = await ensureServer(options.project, port, url, deps, options.platform)
    if (options.platform !== undefined) {
      try {
        await deps.openViewer(options.platform, { project: options.project, url, ...(options.device === undefined ? {} : { device: options.device }) })
      } catch (error) {
        log(`nuib dev: the viewer did not open: ${(error as Error).message}`)
        if (server === undefined) throw error
      }
    } else {
      log('nuib dev: open the host app with nuib dev ios or nuib dev android (--viewer opens the viewer instead)')
    }
    if (server === undefined) return 0
    return await serverEnd(server)
  } finally {
    await cleanup()
    removeStop()
  }
}

/** Starts the dev server unless one already answers at `url`; undefined when an existing one is used. */
async function ensureServer(project: string, port: number, url: string, deps: DevDependencies, opening?: Platform): Promise<DevServer | undefined> {
  if (await deps.serverAnswers(url)) {
    deps.log(`nuib dev: a dev server already answers at ${url}; using it`)
    return undefined
  }
  const server = deps.startServer(project, port, opening)
  deps.log(`nuib dev: started the dev server of ${project} on port ${port} (pid ${server.pid})`)
  let exitCode: number | undefined
  void server.exited.then((code) => {
    exitCode = code
  })
  const deadline = Date.now() + 60_000
  while (!(await deps.serverAnswers(url))) {
    if (exitCode !== undefined) throw new Error(`the dev server exited with ${exitCode}`)
    if (Date.now() > deadline) throw new Error(`the dev server did not answer at ${url} within 60 s`)
    await sleep(250)
  }
  return server
}

/** Undoes the links a `nuib dev ios|android` made and could not undo because it was killed. */
async function repairLeftLinks(project: string, deps: DevDependencies): Promise<void> {
  for (const record of await readLinks(project)) {
    if (record.owner === undefined || record.owner.pid === process.pid || isRunning(record.owner.pid)) continue
    await deps.unlink(record)
    await removeLink(project, record)
    deps.log(`nuib dev: repaired a link left by a nuib dev that is no longer running (pid ${record.owner.pid}): ${record.target} points at its published dependency again`)
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** nitro-ui-cli's `start` for the project, with the port in NITRO_DEV_SERVER_URL; the terminal keys reach it. */
function startDevServer(project: string, port: number, opening?: Platform): DevServer {
  const cli = join(packageDirectory('nitro-ui-cli', project), 'src/cli.ts')
  const child = spawn(bunExecutable(), [cli, 'start'], {
    cwd: project,
    // NITRO_DEV_OPENING_APP: the bundler's first line says the app is being opened, not how to open one.
    env: { ...process.env, NITRO_DEV_SERVER_URL: devServerUrl(port), ...(opening === undefined ? {} : { NITRO_DEV_OPENING_APP: opening }) },
    stdio: 'inherit',
  })
  return {
    pid: child.pid!,
    exited: exited(child),
    // nitro-ui's `start` runs the bundler's dev server as its own child and does not pass signals on, so stop its
    // children first; Ctrl+C in a terminal reaches the whole process group anyway.
    stop: () => {
      if (child.exitCode !== null) return
      spawnSync('pkill', ['-TERM', '-P', String(child.pid)])
      child.kill('SIGTERM')
    },
  }
}
