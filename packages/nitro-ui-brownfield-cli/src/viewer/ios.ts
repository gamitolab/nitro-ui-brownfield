import { existsSync } from 'node:fs'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { packageCommand } from '../commands/package'
import { iosTools, pickDevice } from '../platform/ios'
import { run } from '../process'
import { VIEWER_TEMPLATES, type ViewerInputs, type ViewerManifest } from './cache'
import type { BuildRequest, Log, OpenRequest, StageRequest, ViewerData, ViewerPlatform } from './index'

/**
 * iOS viewer. The template (`viewer/ios`) is a SwiftUI app with a UI-test target whose only dependency is a local
 * Swift package named `ViewerArtifact`. That package is the one project-specific source and is generated here:
 * it depends on the artifact's SwiftPM wrapper (dev variant, simulator slice) and exposes the typed catalogue's
 * names and the generated `start`. Everything else the viewer does goes through the artifact's public API.
 *
 * Built once per cache key with `xcodebuild` for the simulator; at every `nuib dev` the cached app is copied, the
 * current `<Name>.framework` and `viewer.json` are put into the copy, and the copy is installed and paired.
 */
export type Exec = (command: string[]) => Promise<string>

/** Where the viewer's artifact goes: apart from `.nuib/out` and `.nuib/out-dev`, which apps reference. */
export function viewerArtifactDirectory(project: string): string {
  return join(project, '.nuib', 'viewer', 'ios', 'artifact')
}

export function iosViewer(exec: Exec = (command) => run(command)): ViewerPlatform {
  return {
    platform: 'ios',
    template: VIEWER_TEMPLATES.ios,
    appFile: 'Viewer.app',

    async packageArtifact({ project, log }) {
      const out = viewerArtifactDirectory(project)
      const { manifest } = await packageCommand(
        { project, platform: 'ios', variant: 'dev', out, iosSlices: ['simulator'], androidAbis: [], iosExportList: true },
        (line) => log(`  ${line}`),
      )
      const ios = (manifest.platforms as { ios?: { swiftPackage: string } }).ios
      if (ios === undefined) throw new Error('nuib package wrote no iOS output for the viewer')
      return { manifest: manifest as unknown as ViewerManifest, artifact: join(out, ios.swiftPackage) }
    },

    async build(request: BuildRequest) {
      const projectDirectory = join(request.entry, 'project')
      await renderProject(projectDirectory, request.artifact, request.inputs, request.data)
      const derived = join(request.entry, 'dd')
      const logFile = join(request.entry, 'build.log')
      request.log(`nuib dev: xcodebuild (log ${logFile})`)
      await run(
        [
          'xcodebuild',
          '-project', join(projectDirectory, 'Viewer.xcodeproj'),
          '-scheme', 'Viewer',
          '-configuration', 'Debug',
          '-destination', 'generic/platform=iOS Simulator',
          '-derivedDataPath', derived,
          'ARCHS=arm64',
          'CODE_SIGNING_ALLOWED=NO',
          'build',
        ],
        { log: logFile },
      )
      await cp(join(derived, 'Build', 'Products', 'Debug-iphonesimulator', 'Viewer.app'), request.app, { recursive: true })
      // The build products are large and not needed again: the app is copied at every run.
      await rm(derived, { recursive: true, force: true })
    },

    async stage(request: StageRequest) {
      const staged = join(request.entry, 'staged', 'Viewer.app')
      await rm(join(request.entry, 'staged'), { recursive: true, force: true })
      await mkdir(join(request.entry, 'staged'), { recursive: true })
      await cp(request.app, staged, { recursive: true })
      const name = request.manifest.artifact.name
      const framework = join(staged, 'Frameworks', `${name}.framework`)
      await rm(framework, { recursive: true, force: true })
      await cp(simulatorFramework(request.artifact, name), framework, { recursive: true })
      await writeFile(join(staged, 'viewer.json'), `${JSON.stringify(request.data, null, 2)}\n`)
      // Ad hoc signature over the changed bundle (the simulator accepts it; nothing leaves this machine).
      await exec(['codesign', '--force', '--sign', '-', '--timestamp=none', framework])
      await exec(['codesign', '--force', '--sign', '-', '--timestamp=none', staged])
      return staged
    },

    async pickDevice({ requested }) {
      return (await bootedSimulator(exec, requested)).udid
    },

    async open(request: OpenRequest) {
      const device = await bootedSimulator(exec, request.device)
      await exec(['xcrun', 'simctl', 'install', device.udid, request.app])
      request.log(`nuib dev: installed the viewer ${request.bundleId} on ${device.name} (${device.udid})`)
      // Pairing is the same as for any app built with the dev variant: the library reads the URL at configure.
      await iosTools(exec).attach({ name: request.name, device: device.udid, app: request.bundleId, url: request.url, log: request.log })
      return { device: device.udid }
    },
  }
}

/** The booted simulator for the viewer; the errors name `nuib dev`'s own option, `--device`. */
export async function bootedSimulator(exec: Exec, requested: string | undefined) {
  return pickDevice(await exec(['xcrun', 'simctl', 'list', 'devices', 'booted', '-j']), requested)
}

/** The simulator slice's framework inside the wrapper package's XCFramework. */
export function simulatorFramework(wrapper: string, name: string): string {
  const path = join(wrapper, `${name}.xcframework`, 'ios-arm64-simulator', `${name}.framework`)
  if (!existsSync(path)) throw new Error(`No simulator slice at ${path}: package the dev variant with the simulator slice`)
  return path
}

/**
 * Copies the template to `directory` and writes the project-specific parts: the `ViewerArtifact` package (the
 * artifact's module and its typed catalogue), the bundle id and minimum iOS in the project file, and the data the app
 * bundles by default (`Viewer/viewer.json`; a staged app gets the current one at every run).
 */
export async function renderProject(directory: string, artifact: string, inputs: ViewerInputs, data: ViewerData): Promise<void> {
  await rm(directory, { recursive: true, force: true })
  await cp(VIEWER_TEMPLATES.ios, directory, {
    recursive: true,
    filter: (source) => !/(^|\/)(xcuserdata|\.DS_Store|build)(\/|$)/.test(source.slice(VIEWER_TEMPLATES.ios.length)),
  })
  const pbxproj = join(directory, 'Viewer.xcodeproj', 'project.pbxproj')
  await writeFile(pbxproj, renderProjectFile(await readFile(pbxproj, 'utf8'), inputs))
  const sources = join(directory, 'ViewerArtifact', 'Sources', 'ViewerArtifact')
  await mkdir(sources, { recursive: true })
  await writeFile(join(directory, 'ViewerArtifact', 'Package.swift'), artifactPackage(artifact, inputs))
  await writeFile(join(sources, 'Artifact.swift'), artifactSource(inputs.name))
  await writeFile(join(directory, 'Viewer', 'viewer.json'), `${JSON.stringify(data, null, 2)}\n`)
}

/** The template's project file with this viewer's bundle id and minimum iOS. */
export function renderProjectFile(pbxproj: string, inputs: ViewerInputs): string {
  return pbxproj
    .replaceAll('PRODUCT_BUNDLE_IDENTIFIER = dev.nitroui.brownfield.delivery.viewer;', `PRODUCT_BUNDLE_IDENTIFIER = ${inputs.bundleId};`)
    .replaceAll('IPHONEOS_DEPLOYMENT_TARGET = 16.0;', `IPHONEOS_DEPLOYMENT_TARGET = ${inputs.minimum};`)
}

export function artifactPackage(artifact: string, inputs: ViewerInputs): string {
  return `// swift-tools-version: 5.9
// Generated by nuib dev for the viewer: the one project-specific source. It links the artifact ${inputs.name} (dev
// variant) through its SwiftPM wrapper and nothing else.
import PackageDescription

let package = Package(
  name: "ViewerArtifact",
  platforms: [.iOS(${JSON.stringify(inputs.minimum)})],
  products: [.library(name: "ViewerArtifact", targets: ["ViewerArtifact"])],
  dependencies: [.package(path: ${JSON.stringify(artifact)})],
  targets: [.target(name: "ViewerArtifact", dependencies: [.product(name: ${JSON.stringify(inputs.name)}, package: ${JSON.stringify(inputs.name)})])]
)
`
}

export function artifactSource(name: string): string {
  return `// Generated by nuib dev for the viewer. Re-exports the artifact's public API and names its typed entry points.
@_exported import ${name}

public enum Artifact {
  /// The artifact's name (brownfield.name), which is also its Swift module.
  public static let name = ${JSON.stringify(name)}

  /// The registered surface names, from the typed catalogue \`${name}.surfaces\`.
  public static var catalogue: [String] { ${name}.surfaces.map(\\.name) }

  /// Boots the runtime with the artifact's packaged content; a paired dev build loads the dev server instead.
  @MainActor public static func start(policy: BootPolicy) { ${name}.start(policy: policy) }
}
`
}

export type { Log }
