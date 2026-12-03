import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { run } from '../process'
import { VARIANT_INFO_KEY } from '../variant'
import { VIEWER_ID_PREFIX } from '../viewer/cache'
import type { AttachRequest, AttachResult, DetachRequest, LinkRecord, LinkRequest, PlatformTools } from './index'

/**
 * iOS half of the pairing (the viewer of `nuib dev ios --viewer`) and of `nuib link`.
 *
 * attach/detach (the pairing file, an advanced override of the URL the dev artifact records) work on a booted simulator (`xcrun simctl`): the pairing is a one-line file,
 * `Library/Application Support/nitro-ui-brownfield/dev-server`, in the app's data container, which the library's
 * development build reads at `configure` time (packages/nitro-ui-brownfield/ios/Development.swift). A physical
 * device over USB is not implemented.
 *
 * link adds the locally published wrapper package to the Xcode project's own workspace
 * (`<App>.xcodeproj/project.xcworkspace/contents.xcworkspacedata`). A package in the workspace overrides the
 * project's dependency with the same identity: Xcode's "local package override". The project file is never touched.
 * Xcode honours it when it opens the project; `xcodebuild` does with `-workspace <App>.xcodeproj/project.xcworkspace`
 * (not with `-project`).
 */
export type Exec = (command: string[]) => Promise<string>

export function iosTools(exec: Exec = (command) => run(command)): PlatformTools {
  async function target(request: DetachRequest) {
    const device = pickDevice(await exec(['xcrun', 'simctl', 'list', 'devices', 'booted', '-j']), request.device)
    if (!/^[0-9A-Za-z-]+$/.test(device.udid)) throw new Error(`Unexpected simulator UDID "${device.udid}"`)
    const listing = JSON.parse(await exec(['sh', '-c', `xcrun simctl listapps ${device.udid} | plutil -convert json -o - -`])) as Record<
      string,
      { CFBundleIdentifier?: string; ApplicationType?: string; Path?: string }
    >
    const candidates: InstalledApp[] = []
    for (const [bundleId, app] of Object.entries(listing)) {
      if (app.ApplicationType !== 'User' || app.Path === undefined) continue
      const plist = join(app.Path, 'Frameworks', `${request.name}.framework`, 'Info.plist')
      if (!existsSync(dirname(plist))) continue
      let variant: 'dev' | 'release' = 'release'
      try {
        variant = (await exec(['plutil', '-extract', VARIANT_INFO_KEY, 'raw', plist])).trim() === 'dev' ? 'dev' : 'release'
      } catch {
        // No key: an artifact from before variants existed, which is a release build.
      }
      candidates.push({ bundleId: app.CFBundleIdentifier ?? bundleId, path: app.Path, variant })
    }
    const app = pickApp(candidates, request.app, request.name)
    const container = (await exec(['xcrun', 'simctl', 'get_app_container', device.udid, app, 'data'])).trim()
    return { device, app, pairing: pairingFile(container) }
  }

  async function relaunch(udid: string, app: string, log: (line: string) => void) {
    try {
      await exec(['xcrun', 'simctl', 'terminate', udid, app])
    } catch {
      // Not running.
    }
    await exec(['xcrun', 'simctl', 'launch', udid, app])
    log(`relaunched ${app}`)
  }

  return {
    platform: 'ios',

    async attach(request: AttachRequest): Promise<AttachResult> {
      const { device, app, pairing } = await target(request)
      await mkdir(dirname(pairing), { recursive: true })
      await writeFile(pairing, `${request.url}\n`)
      request.log(`paired ${app} on ${device.name} (${device.udid}) with ${request.url}: wrote ${pairing}`)
      await relaunch(device.udid, app, request.log)
      return { device: device.udid, app, pairing }
    },

    async detach(request: DetachRequest): Promise<AttachResult> {
      const { device, app, pairing } = await target(request)
      await rm(pairing, { force: true })
      request.log(`unpaired ${app} on ${device.name} (${device.udid}): removed ${pairing}`)
      await relaunch(device.udid, app, request.log)
      return { device: device.udid, app, pairing }
    },

    async link(request: LinkRequest): Promise<LinkRecord> {
      const project = await findXcodeProject(request.target)
      await requirePackageDependency(project, request.name)
      const file = join(project, 'project.xcworkspace', 'contents.xcworkspacedata')
      const created = !existsSync(file)
      const current = created ? null : await readFile(file, 'utf8')
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, addOverride(current, request.artifact))
      request.log(`linked ${basename(project)} to the local ${request.variant} artifact ${request.artifact}`)
      request.log(`  changed: ${file} (${created ? 'created' : 'one FileRef added'}); the project file is unchanged`)
      // Xcode projects usually commit this file, and the override is an absolute path on this machine.
      if (await trackedByGit(file, exec)) {
        request.log(`warning: ${file} is tracked by git. While linked it points at ${request.artifact}, a path on this machine: do not commit it (nuib unlink restores it).`)
      }
      return { platform: 'ios', target: request.target, project, file, created, artifact: request.artifact, variant: request.variant }
    },

    async unlink(record: LinkRecord, log: (line: string) => void): Promise<void> {
      if (!existsSync(record.file)) {
        log(`nothing to undo: ${record.file} does not exist`)
        return
      }
      const text = removeOverride(await readFile(record.file, 'utf8'), record.artifact)
      if (record.created && text === DEFAULT_WORKSPACE) {
        await rm(record.file)
        log(`unlinked ${basename(record.project)}: removed ${record.file}, which link had created`)
      } else {
        await writeFile(record.file, text)
        log(`unlinked ${basename(record.project)}: removed the FileRef of ${record.artifact} from ${record.file}`)
      }
    },
  }
}

/** Whether git tracks `file` (false outside a repository or without git). */
async function trackedByGit(file: string, exec: Exec): Promise<boolean> {
  try {
    await exec(['git', '-C', dirname(file), 'ls-files', '--error-unmatch', file])
    return true
  } catch {
    return false
  }
}

// MARK: Device and app

interface SimulatorDevice {
  udid: string
  name: string
}

/** The booted simulator to use: the only one, or the one `--device` names (UDID or name). */
export function pickDevice(listJson: string, requested: string | undefined): SimulatorDevice {
  const list = JSON.parse(listJson) as { devices: Record<string, { udid: string; name: string; state: string }[]> }
  const booted = Object.values(list.devices)
    .flat()
    .filter((device) => device.state === 'Booted')
    .map(({ udid, name }) => ({ udid, name }))
  const names = booted.map((device) => `${device.name} ${device.udid}`).join(', ')
  if (requested !== undefined) {
    const device = booted.find((candidate) => candidate.udid === requested) ?? booted.find((candidate) => candidate.name === requested)
    if (device === undefined) throw new Error(`No booted simulator is "${requested}" (booted: ${names || 'none'})`)
    return device
  }
  if (booted.length === 0) throw new Error('No simulator is booted: boot one, then run the command again')
  if (booted.length > 1) throw new Error(`${booted.length} simulators are booted (${names}): pass --device <udid>`)
  return booted[0]!
}

export interface InstalledApp {
  bundleId: string
  path: string
  variant: 'dev' | 'release'
}

/** The app to pair: the one `--app` names, or the only installed app that embeds the artifact's dev variant. */
export function pickApp(apps: InstalledApp[], requested: string | undefined, name: string): string {
  const releaseError = (bundleId: string) =>
    new Error(
      `${bundleId} embeds the release variant of ${name}, which never reads a pairing. Link the dev variant (nuib link --dev <app project>), rebuild and install the app, then attach again.`,
    )
  if (requested !== undefined) {
    const app = apps.find((candidate) => candidate.bundleId === requested)
    if (app === undefined) throw new Error(`${requested} is not installed on this simulator or does not embed ${name}.framework`)
    if (app.variant !== 'dev') throw releaseError(app.bundleId)
    return app.bundleId
  }
  // The viewer (nuib dev; `viewerBundleId` in src/viewer/cache.ts) embeds the dev variant too: without --app it is
  // left out, so it never makes an attach ambiguous.
  const viewers = apps.filter((app) => app.bundleId.startsWith(VIEWER_ID_PREFIX)).map((app) => app.bundleId)
  apps = apps.filter((app) => !app.bundleId.startsWith(VIEWER_ID_PREFIX))
  const leftOut = viewers.length === 0 ? '' : ` (the viewer ${viewers.join(', ')} is left out; pass --app to pair it)`
  if (apps.length === 0) throw new Error(`No app on this simulator embeds ${name}.framework${leftOut}: build and install the app first`)
  const dev = apps.filter((app) => app.variant === 'dev')
  if (dev.length === 1) return dev[0]!.bundleId
  if (dev.length > 1) {
    throw new Error(`${dev.length} apps embed the dev variant of ${name} (${dev.map((app) => app.bundleId).join(', ')}): pass --app <bundle id>`)
  }
  if (apps.length === 1) throw releaseError(apps[0]!.bundleId)
  throw new Error(`Every app that embeds ${name} embeds its release variant (${apps.map((app) => app.bundleId).join(', ')}): link the dev variant first`)
}

/** Where the library's development build reads the pairing, inside the app's data container. */
export function pairingFile(container: string): string {
  return join(container, 'Library', 'Application Support', 'nitro-ui-brownfield', 'dev-server')
}

// MARK: Xcode project and workspace

const SKIPPED = new Set(['node_modules', 'Pods', 'build', 'DerivedData', '.git', '.build', '.nitro', '.nuib'])

/** The Xcode project of a native app: the path itself, or the one `.xcodeproj` up to two levels below it. */
export async function findXcodeProject(target: string): Promise<string> {
  if (!existsSync(target)) throw new Error(`No Xcode project at ${target}`)
  if (target.endsWith('.xcodeproj')) return target
  const found: string[] = []
  const visit = async (directory: string, depth: number) => {
    for (const entry of (await readdir(directory)).sort()) {
      if (SKIPPED.has(entry) || entry.startsWith('.')) continue
      const path = join(directory, entry)
      if (!(await stat(path)).isDirectory()) continue
      if (entry.endsWith('.xcodeproj')) found.push(path)
      else if (depth < 2) await visit(path, depth + 1)
    }
  }
  await visit(target, 1)
  if (found.length === 0) throw new Error(`No Xcode project at ${target} (looked two levels deep)`)
  if (found.length > 1) throw new Error(`${found.length} Xcode projects under ${target} (${found.join(', ')}): pass the .xcodeproj`)
  return found[0]!
}

export interface PackageReference {
  kind: 'local' | 'remote'
  location: string
  /** SwiftPM's identity: the last path component, without `.git`, in lower case. */
  identity: string
}

/** Refuses a project that does not depend on the artifact's Swift package: there would be nothing to override. */
export async function requirePackageDependency(project: string, name: string): Promise<void> {
  const pbxproj = await readFile(join(project, 'project.pbxproj'), 'utf8').catch(() => '')
  const identity = name.toLowerCase()
  if (!packageReferences(pbxproj).some((reference) => reference.identity === identity)) {
    throw new Error(`${basename(project)} has no Swift package dependency named ${name}: add the published package to the app first, then link`)
  }
}

/** The Swift package dependencies a project file declares, in file order. */
export function packageReferences(pbxproj: string): PackageReference[] {
  const pattern = /isa = (XCLocalSwiftPackageReference|XCRemoteSwiftPackageReference);\s*(?:relativePath|repositoryURL) = "?([^";]+)"?;/g
  return [...pbxproj.matchAll(pattern)].map((match) => {
    const location = match[2]!
    const identity = basename(location.replace(/\/+$/, '')).replace(/\.git$/, '').toLowerCase()
    return { kind: match[1] === 'XCLocalSwiftPackageReference' ? 'local' : 'remote', location, identity }
  })
}

/** What Xcode writes for a project's own workspace. */
export const DEFAULT_WORKSPACE = `<?xml version="1.0" encoding="UTF-8"?>
<Workspace
   version = "1.0">
   <FileRef
      location = "self:">
   </FileRef>
</Workspace>
`

const fileRef = (path: string) => `   <FileRef\n      location = "absolute:${path}">\n   </FileRef>\n`

/** Adds the local package to the workspace, replacing an earlier override of the same package (same directory name). */
export function addOverride(workspace: string | null, artifact: string): string {
  const text = (workspace ?? DEFAULT_WORKSPACE).replace(/   <FileRef\n      location = "absolute:([^"]+)">\n   <\/FileRef>\n/g, (block, path: string) =>
    basename(path) === basename(artifact) ? '' : block,
  )
  if (!text.includes('</Workspace>')) throw new Error('The project workspace has no </Workspace>; fix or delete it, then link again')
  return text.replace('</Workspace>', `${fileRef(artifact)}</Workspace>`)
}

/** Removes exactly the FileRef `addOverride` added for `artifact`. */
export function removeOverride(workspace: string, artifact: string): string {
  return workspace.replace(fileRef(artifact), '')
}
