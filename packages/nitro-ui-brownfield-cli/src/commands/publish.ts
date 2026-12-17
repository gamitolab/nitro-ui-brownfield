import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { formatCheckReport, type CheckReport } from '../check/report'
import { readBrownfieldConfig } from '../config'
import { contractHash } from '../contract'
import { readProjectContract } from '../contracts/read'
import { type Manifest, ManifestError, readManifestFile } from '../manifest'
import { linkRefusal } from '../links'
import { verifyPackaged } from '../packaged'
import {
  createRegistry,
  mavenMetadata,
  previousVersion,
  publishedVersions,
  readIndex,
  RegistryError,
  versionDirectory,
  writeIndex,
} from '../publish/registry'
import { formatSizeReport, sizeReport } from '../publish/size-report'
import { SYMBOLS_DIRECTORY } from '../publish/symbols'
import { defaultOutDirectory } from '../variant'
import { directoryEntries, writeZip } from '../zip'
import { type CheckOptions, runCheck } from './check'

export const usage = `nuib publish [options]

Publishes what nuib package produced (<project>/.nuib/out) as one version in a local registry directory. Nothing leaves
this machine: no network, no credentials, no remote. Per version (docs/publish.md):
  iOS      swiftpm/: the XCFramework as a zip, its SwiftPM checksum and a Package.swift with a binaryTarget
  Android  maven/<group>/<artifact>/<version>/ at the registry root: the AAR and its POM, a Maven repository
  both     manifest.json, symbols/ (dSYM, unstripped .so, source maps), size-report.json and size-report.txt

Before writing anything it refuses:
  - while <project>/.nuib/links.json records a link (nuib link, or one a nuib dev ios|android left behind): a linked
    app builds from this machine's artifact; clear it with nuib unlink <app>;
  - a version that is already published, unless --force (which replaces it);
  - a packaged manifest that is not the current sources' (another version or another contract): package again;
  - the dev variant (only release is published), by the manifest and by the variant each binary records
    (NitroUIBrownfieldVariant in every XCFramework slice's Info.plist, the AAR's assets/nitro-ui-brownfield/variant);
  - packaged files that are not the ones the manifest records (SHA-256 of every file): a binary replaced, added or
    removed after nuib package;
  - a manifest in another format than nuib.manifest/6 (the packaged one or the previous published one): package
    again with this version of nuib;
  - a version that fails the check policy against the last published version (nuib check: the contract diff, the
    version proposal; a contract break needs a major bump).

Options:
  --registry <dir>   the registry (default: brownfield.registry in package.json, relative to the project)
  --force            replace a version that is already published
  --out <dir>        what nuib package wrote (default: <project>/.nuib/out)
  --project <dir>    the React project (default: the current directory)
  -h, --help         this text

Exit codes: 0 published; 1 refused or failed (the reason is printed).`

export interface PublishOptions {
  project: string
  registry?: string
  out?: string
  force: boolean
}

export function parsePublishArguments(args: string[], cwd: string): PublishOptions | 'help' {
  const options: PublishOptions = { project: cwd, force: false }
  for (let index = 0; index < args.length; index++) {
    const argument = args[index]!
    const value = () => {
      const next = args[++index]
      if (next === undefined || next.startsWith('--')) throw new Error(`${argument} needs a value`)
      return next
    }
    switch (argument) {
      case '-h':
      case '--help':
        return 'help'
      case '--registry':
        options.registry = resolve(cwd, value())
        break
      case '--out':
        options.out = resolve(cwd, value())
        break
      case '--project':
        options.project = resolve(cwd, value())
        break
      case '--force':
        options.force = true
        break
      default:
        throw new Error(`Unknown option "${argument}". Run nuib publish --help.`)
    }
  }
  return options
}

export class PublishError extends Error {
  override name = 'PublishError'
}

export interface PublishDependencies {
  /** The check policy; `nuib check`'s own by default. */
  check: (options: CheckOptions) => Promise<CheckReport>
  now: () => Date
  log: (line: string) => void
}

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

/** The registry directory: --registry, else brownfield.registry relative to the project. */
export function registryDirectory(project: string, explicit: string | undefined, configured: string | undefined): string {
  if (explicit !== undefined) return explicit
  if (configured !== undefined) return resolve(project, configured)
  throw new PublishError('No registry: add "registry" to the brownfield key (for example "../../build/nuib-registry") or pass --registry <dir>.')
}

/** The SwiftPM package of a published version: a binary target over the zip beside it. */
export function publishedSwiftPackage(name: string, minimum: string, version: string, checksum: string): string {
  return `// swift-tools-version: 5.9
// Written by nuib publish: ${name} ${version}. Add this directory as a local package and link the product "${name}";
// then \`import ${name}\`. Served from a URL later, the target becomes:
//   .binaryTarget(name: "${name}", url: "<base URL>/${name}.xcframework.zip", checksum: "${checksum}")
import PackageDescription

let package = Package(
  name: "${name}",
  platforms: [.iOS("${minimum}")],
  products: [.library(name: "${name}", targets: ["${name}"])],
  targets: [.binaryTarget(name: "${name}", path: "${name}.xcframework.zip")]
)
`
}

async function copyTree(source: string, destination: string): Promise<void> {
  await mkdir(dirname(destination), { recursive: true })
  // Links stay links, with their targets as written (cp -R does the same; this needs no external tool).
  await cp(source, destination, { recursive: true, verbatimSymlinks: true })
}

/** Refuses a packaged output that does not belong to the current sources, or whose files are not the manifest's. */
async function checkPackaged(manifest: Manifest, location: string, out: string, config: { name: string; version: string }, freshContract: string): Promise<void> {
  const problems: string[] = []
  if (manifest.artifact.name !== config.name) problems.push(`it is ${manifest.artifact.name}, the project is ${config.name}`)
  if (manifest.artifact.version !== config.version) problems.push(`it is version ${manifest.artifact.version}, brownfield.version is ${config.version}`)
  if (manifest.hashes.contract !== freshContract) problems.push('its contract differs from the sources')
  if (problems.length > 0) throw new PublishError(`${location} is not the current sources' package (${problems.join('; ')}): run nuib package again.`)
  if (manifest.artifact.variant !== 'release') throw new PublishError(`${location} is the ${manifest.artifact.variant} variant; only the release variant is published (the dev variant is for development builds and is never shipped).`)
  const files = await verifyPackaged(out, manifest)
  if (files.length > 0) throw new PublishError(`${out} does not hold what ${location} describes:\n${files.map((problem) => `  - ${problem}`).join('\n')}\nNothing was published: run nuib package again.`)
}

export async function publishCommand(options: PublishOptions, dependencies: Partial<PublishDependencies> = {}) {
  // No default sources: the previous manifest is exactly the one chosen here (none for a first version).
  const deps: PublishDependencies = { check: (checkOptions) => runCheck(checkOptions, { sources: [] }), now: () => new Date(), log: console.log, ...dependencies }
  const { project, force } = options
  const config = await readBrownfieldConfig(project, [])
  const refusal = await linkRefusal(project, 'nuib publish')
  if (refusal !== undefined) throw new PublishError(refusal)
  const registry = registryDirectory(project, options.registry, config.registry)
  const out = options.out ?? defaultOutDirectory(project, 'release')
  const manifestFile = join(out, 'manifest.json')
  if (!existsSync(manifestFile)) throw new PublishError(`No packaged manifest at ${manifestFile}: run nuib package first.`)
  const manifest = await readManifestFile(manifestFile)
  await checkPackaged(manifest, manifestFile, out, config, contractHash((await readProjectContract(project, config.name)).contract))
  const { name, version } = manifest.artifact

  // Refuse a republish before anything else is computed.
  const published = await publishedVersions(registry, name)
  const existing = published.find((entry) => entry.version === version)
  if (existing !== undefined && !force) {
    throw new PublishError(`${name} ${version} is already published in ${registry} (${existing.published}, ${existing.platforms.join(' + ')}). Bump brownfield.version, or pass --force to replace it.`)
  }

  // The check policy against the last published version (not this one: a --force republish is compared with the one before).
  const previous = previousVersion(published.map((entry) => entry.version), version, false)
  const previousFile = previous === undefined ? undefined : join(versionDirectory(registry, name, previous), 'manifest.json')
  const report = await deps.check({ project, against: previousFile, manifest: manifestFile, json: false })
  deps.log(formatCheckReport(report))
  if (report.failures.length > 0) {
    throw new PublishError(`${name} ${version} is not published: nuib check fails (${report.failures.join(', ')})${previous === undefined ? '' : ` against ${previous}`}.`)
  }
  const previousManifest = previousFile === undefined ? undefined : await readManifestFile(previousFile)

  // Write the version in a staging directory, then move it into place.
  await createRegistry(registry)
  const target = versionDirectory(registry, name, version)
  const staging = join(registry, name, `.staging-${version}`)
  await rm(staging, { recursive: true, force: true })
  await mkdir(staging, { recursive: true })
  await writeFile(join(staging, 'manifest.json'), await readFile(manifestFile))
  if (existsSync(join(out, SYMBOLS_DIRECTORY))) await copyTree(join(out, SYMBOLS_DIRECTORY), join(staging, SYMBOLS_DIRECTORY))

  const platforms: string[] = []
  const ios = manifest.platforms.ios
  let checksum: string | undefined
  if (ios !== undefined) {
    const module = ios.module
    const xcframework = join(out, ios.swiftPackage, `${module}.xcframework`)
    if (!existsSync(xcframework)) throw new PublishError(`No XCFramework at ${xcframework}: run nuib package again.`)
    const swiftpm = join(staging, 'swiftpm')
    await mkdir(swiftpm, { recursive: true })
    const zip = join(swiftpm, `${module}.xcframework.zip`)
    // The XCFramework under its own name, links kept as links, nothing of this machine recorded (zip.ts): SwiftPM's
    // checksum of a binary target is the SHA-256 of this file.
    const archive = writeZip(await directoryEntries(xcframework))
    await writeFile(zip, archive)
    checksum = sha256(archive)
    await writeFile(join(swiftpm, 'checksum.txt'), `${checksum}\n`)
    await writeFile(join(swiftpm, 'Package.swift'), publishedSwiftPackage(module, ios.minimum, version, checksum))
    platforms.push('ios')
  }

  const android = manifest.platforms.android
  let mavenTarget: string | undefined
  let mavenStaging: string | undefined
  if (android !== undefined) {
    const [group, artifact] = android.coordinate.split(':') as [string, string]
    const source = join(out, android.repository, group.replaceAll('.', '/'), artifact, version)
    const aar = join(source, `${artifact}-${version}.aar`)
    if (!existsSync(aar) || !existsSync(join(source, `${artifact}-${version}.pom`))) throw new PublishError(`No AAR and POM in ${source}: run nuib package again.`)
    const artifactDirectory = join(registry, 'maven', group.replaceAll('.', '/'), artifact)
    mavenTarget = join(artifactDirectory, version)
    mavenStaging = join(artifactDirectory, `.staging-${version}`)
    await rm(mavenStaging, { recursive: true, force: true })
    await mkdir(mavenStaging, { recursive: true })
    for (const file of await readdir(source)) await writeFile(join(mavenStaging, file), await readFile(join(source, file)))
    platforms.push('android')
  }

  const sizes = sizeReport(manifest, previousManifest)
  const sizeText = formatSizeReport(sizes)
  await writeFile(join(staging, 'size-report.json'), `${JSON.stringify(sizes, null, 2)}\n`)
  await writeFile(join(staging, 'size-report.txt'), `${sizeText}\n`)

  // Move into place; a --force republish replaces the old directories only now.
  await rm(target, { recursive: true, force: true })
  await rename(staging, target)
  if (mavenTarget !== undefined && mavenStaging !== undefined) {
    await rm(mavenTarget, { recursive: true, force: true })
    await rename(mavenStaging, mavenTarget)
  }
  const index = await readIndex(registry)
  const entry = (index.artifacts[name] ??= { versions: [] })
  entry.versions = entry.versions.filter((item) => item.version !== version)
  entry.versions.push({ version, platforms, contract: manifest.hashes.contract, published: deps.now().toISOString() })
  await writeIndex(registry, index)
  if (android !== undefined) {
    const [group, artifact] = android.coordinate.split(':') as [string, string]
    const versions = (index.artifacts[name]?.versions ?? []).filter((item) => item.platforms.includes('android')).map((item) => item.version)
    await writeFile(join(registry, 'maven', group.replaceAll('.', '/'), artifact, 'maven-metadata.xml'), mavenMetadata(group, artifact, versions, deps.now()))
  }

  deps.log('')
  deps.log(sizeText)
  deps.log('')
  deps.log(`published ${name} ${version} (${platforms.join(' + ')}) to ${relative(process.cwd(), target) || target}${existing === undefined ? '' : ' (replaced)'}`)
  if (checksum !== undefined) deps.log(`  SwiftPM: ${join(target, 'swiftpm')} (checksum ${checksum})`)
  if (android !== undefined) deps.log(`  Maven: ${join(registry, 'maven')} → implementation("${android.coordinate}")`)
  return { registry, version: target, previous, checksum, sizes, report }
}

export { ManifestError, RegistryError }
