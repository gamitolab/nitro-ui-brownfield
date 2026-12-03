import { describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { devCommand, type DevDependencies, type DevServer } from '../src/commands/dev'
import type { HostTools } from '../src/host'
import { readLinks, recordLink } from '../src/links'
import type { LinkRecord } from '../src/platform'

// nuib dev, nuib dev ios|android and their clean exit, through devCommand with its side effects
// (server, link, native build, device) replaced by recorders.

async function project(brownfield: Record<string, unknown> = {}): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'nuib-devflow-'))
  await writeFile(
    join(directory, 'package.json'),
    JSON.stringify({
      name: 'shop',
      brownfield: { name: 'ShopReact', version: '1.0.0', ios: { minimum: '16.0' }, android: { minSdk: 26, group: 'dev.example', artifact: 'shop-react' }, ...brownfield },
    }),
  )
  return directory
}

const hosts = { hosts: { ios: '../ios-app', android: { path: '../android-app' } } }

/** A fake world: every dependency records an event; the server runs until `finish` or `stop`. */
function world(options: { answers?: boolean; failAt?: string } = {}) {
  const events: string[] = []
  const lines: string[] = []
  let stopHandler: ((signal: NodeJS.Signals) => Promise<void>) | undefined
  let finish: (code: number) => void = () => {}
  const exits: number[] = []
  const openings: (string | undefined)[] = []
  let started = false
  const step = (name: string) => {
    events.push(name)
    if (options.failAt === name) throw new Error(`${name} failed`)
  }
  const host = (platform: 'ios' | 'android'): HostTools => ({
    platform,
    async pickDevice(requested) {
      step(`device ${requested ?? '(only one)'}`)
      return { id: platform === 'ios' ? 'SIM-1' : 'emulator-5554', name: 'Device' }
    },
    async prepare(request) {
      step(`prepare ${request.host.path}`)
      return { project: `/resolved/${request.host.path}` }
    },
    async build(request) {
      step(`build ${request.plan.project} on ${request.device.id}`)
      return { app: '/build/App', appId: 'dev.example.shop' }
    },
    async install(request) {
      step(`install ${request.appId}`)
      return 'installed'
    },
    async forward(request) {
      step(`forward ${request.port}`)
    },
    async launch(request) {
      step(`launch ${request.appId}`)
    },
  })
  const deps: Partial<DevDependencies> = {
    log: (line) => lines.push(line),
    // An existing server answers from the start; the one nuib dev starts answers once started.
    serverAnswers: async () => options.answers === true || started,
    startServer: (_project, port, opening): DevServer => {
      openings.push(opening)
      step(`server ${port}`)
      started = true
      return {
        pid: 4242,
        exited: new Promise<number>((resolve) => {
          finish = resolve
        }),
        stop: () => {
          events.push('server stop')
          finish(143)
        },
      }
    },
    link: async (linkOptions) => {
      step(`link ${linkOptions.variant} ${linkOptions.platform} ${linkOptions.target} ${linkOptions.devServerUrl}`)
      const record: LinkRecord = {
        platform: linkOptions.platform!,
        target: linkOptions.target,
        project: linkOptions.target,
        file: '/f',
        created: true,
        artifact: '/a',
        variant: 'dev',
        owner: { command: 'nuib dev', pid: linkOptions.owner! },
      }
      await recordLink(linkOptions.project, record)
      return record
    },
    unlink: async (record) => {
      events.push(`unlink ${record.target}`)
    },
    host,
    openViewer: async (platform, viewerOptions) => {
      events.push(`viewer ${platform} ${viewerOptions.url} ${viewerOptions.device ?? '(only one)'}`)
    },
    onStop: (handler) => {
      stopHandler = handler
      return () => {
        stopHandler = undefined
      }
    },
    exit: (code) => {
      exits.push(code)
    },
  }
  return {
    events,
    lines,
    deps,
    exits,
    openings,
    finish: (code: number) => finish(code),
    stop: (signal: NodeJS.Signals) => stopHandler!(signal),
    hasStopHandler: () => stopHandler !== undefined,
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

describe('nuib dev: the dev server only', () => {
  test('starts the server on dev.port, links nothing, opens nothing, and says how to open an app', async () => {
    const directory = await project({ dev: { port: 8090 } })
    const w = world()
    const running = devCommand({ project: directory, viewer: false }, w.deps)
    await settle()
    w.finish(0)
    expect(await running).toBe(0)
    expect(w.events).toEqual(['server 8090'])
    expect(w.openings).toEqual([undefined])
    expect(w.lines.join('\n')).toContain('open the host app with nuib dev ios or nuib dev android (--viewer opens the viewer instead)')
  })

  test('--port wins over dev.port; 8081 without either (as before)', async () => {
    for (const [brownfield, port, expected] of [[{ dev: { port: 8090 } }, 8092, 'server 8092'], [{}, undefined, 'server 8081']] as const) {
      const w = world()
      const running = devCommand({ project: await project(brownfield), viewer: false, ...(port === undefined ? {} : { port }) }, w.deps)
      await settle()
      w.finish(0)
      await running
      expect(w.events).toEqual([expected])
    }
  })

  test('a server that already answers is reused, and the command ends', async () => {
    const w = world({ answers: true })
    expect(await devCommand({ project: await project(), viewer: false }, w.deps)).toBe(0)
    expect(w.events).toEqual([])
    expect(w.lines.join('\n')).toContain('a dev server already answers at http://localhost:8081; using it')
  })
})

describe('nuib dev ios|android: the host app with the project live inside it', () => {
  test('without hosts.<platform> it stops and names the field to add', async () => {
    const directory = await project()
    const w = world()
    await expect(devCommand({ project: directory, platform: 'ios', viewer: false }, w.deps)).rejects.toThrow(
      `nuib dev ios needs the native app: add "hosts": {"ios": "<path of the app's project, relative to this project>"} to the brownfield key in ${join(directory, 'package.json')} (or open the viewer: nuib dev ios --viewer)`,
    )
    expect(w.events).toEqual([])
  })

  test('iOS, in order: device, dev package and link, build, install, server, launch; quitting the server unlinks', async () => {
    const directory = await project({ ...hosts, dev: { port: 8090 } })
    const w = world()
    const running = devCommand({ project: directory, platform: 'ios', viewer: false }, w.deps)
    await settle()
    expect(w.events).toEqual([
      'device (only one)',
      'prepare ../ios-app',
      `link dev ios ${join(directory, '../ios-app')} http://localhost:8090`,
      `build /resolved/../ios-app on SIM-1`,
      'install dev.example.shop',
      'forward 8090',
      'server 8090',
      'launch dev.example.shop',
    ])
    expect((await readLinks(directory)).map((link) => link.owner)).toEqual([{ command: 'nuib dev', pid: process.pid }])
    // The server it starts is told an app is being opened, so its first line does not say how to open one.
    expect(w.openings).toEqual(['ios'])
    w.finish(0) // q in the server's terminal
    expect(await running).toBe(0)
    expect(w.events.at(-1)).toBe(`unlink ${join(directory, '../ios-app')}`)
    expect(await readLinks(directory)).toEqual([])
    expect(w.hasStopHandler()).toBe(false)
  })

  test('what can stop the command (host path, scheme, wrapper) is checked before the dev package is built', async () => {
    for (const platform of ['ios', 'android'] as const) {
      const directory = await project(hosts)
      const path = platform === 'ios' ? '../ios-app' : '../android-app'
      const w = world({ failAt: `prepare ${path}` })
      await expect(devCommand({ project: directory, platform, viewer: false }, w.deps)).rejects.toThrow(`prepare ${path} failed`)
      expect(w.events).toEqual(['device (only one)', `prepare ${path}`])
      expect(await readLinks(directory)).toEqual([])
    }
  })

  test('Android: the same order; --device and --port reach the device step and the recorded URL', async () => {
    const directory = await project(hosts)
    const w = world()
    const running = devCommand({ project: directory, platform: 'android', viewer: false, device: 'emulator-5554', port: 8092 }, w.deps)
    await settle()
    w.finish(0)
    await running
    expect(w.events).toEqual([
      'device emulator-5554',
      'prepare ../android-app',
      `link dev android ${join(directory, '../android-app')} http://localhost:8092`,
      `build /resolved/../android-app on emulator-5554`,
      'install dev.example.shop',
      'forward 8092',
      'server 8092',
      'launch dev.example.shop',
      `unlink ${join(directory, '../android-app')}`,
    ])
  })

  test('a server that already answers is used; the host is pointed back at once and the command ends', async () => {
    const directory = await project(hosts)
    const w = world({ answers: true })
    expect(await devCommand({ project: directory, platform: 'ios', viewer: false }, w.deps)).toBe(0)
    expect(w.events.filter((event) => event.startsWith('server'))).toEqual([])
    expect(w.events.slice(-2)).toEqual(['launch dev.example.shop', `unlink ${join(directory, '../ios-app')}`])
    expect(await readLinks(directory)).toEqual([])
  })
})

describe('nuib dev ios|android: clean exit', () => {
  test('a crash of the command after the link points the host back and reports the error', async () => {
    const directory = await project(hosts)
    const w = world({ failAt: 'install dev.example.shop' })
    await expect(devCommand({ project: directory, platform: 'ios', viewer: false }, w.deps)).rejects.toThrow('install dev.example.shop failed')
    expect(w.events.at(-1)).toBe(`unlink ${join(directory, '../ios-app')}`)
    expect(await readLinks(directory)).toEqual([])
  })

  test('Ctrl-C (SIGINT) stops the server, points the host back, then exits with 130', async () => {
    const directory = await project(hosts)
    const w = world()
    const running = devCommand({ project: directory, platform: 'android', viewer: false }, w.deps)
    await settle()
    await w.stop('SIGINT')
    expect(w.events).toContain('server stop')
    expect(w.events).toContain(`unlink ${join(directory, '../android-app')}`)
    expect(await readLinks(directory)).toEqual([])
    expect(w.exits).toEqual([130])
    await running
    // The host is pointed back once, not again when the command returns.
    expect(w.events.filter((event) => event.startsWith('unlink'))).toHaveLength(1)
  })

  test('a link left by a killed nuib dev is repaired by the next nuib dev; a live one and a manual one are kept', async () => {
    const directory = await project()
    const dead = Bun.spawnSync(['true']).pid
    const left: LinkRecord = { platform: 'ios', target: '/apps/left', project: '/apps/left', file: '/f', created: true, artifact: '/a', variant: 'dev', owner: { command: 'nuib dev', pid: dead } }
    const live: LinkRecord = { ...left, target: '/apps/live', project: '/apps/live', owner: { command: 'nuib dev', pid: process.ppid } }
    const manual: LinkRecord = { ...left, target: '/apps/manual', project: '/apps/manual', owner: undefined }
    delete manual.owner
    for (const record of [left, live, manual]) await recordLink(directory, record)
    const w = world({ answers: true })
    await devCommand({ project: directory, viewer: false }, w.deps)
    expect(w.events).toEqual(['unlink /apps/left'])
    expect((await readLinks(directory)).map((link) => link.target)).toEqual(['/apps/live', '/apps/manual'])
    expect(w.lines.join('\n')).toContain(`repaired a link left by a nuib dev that is no longer running (pid ${dead}): /apps/left points at its published dependency again`)
  })
})

describe('nuib dev ios|android --viewer', () => {
  test('opens the viewer instead of the host: no hosts needed, nothing linked', async () => {
    const directory = await project({ dev: { port: 8090 } })
    const w = world()
    const running = devCommand({ project: directory, platform: 'ios', viewer: true, device: 'SIM-2' }, w.deps)
    await settle()
    w.finish(0)
    await running
    expect(w.events).toEqual(['server 8090', 'viewer ios http://localhost:8090 SIM-2'])
    expect(w.openings).toEqual(['ios'])
    expect(JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')).brownfield.hosts).toBeUndefined()
  })
})
