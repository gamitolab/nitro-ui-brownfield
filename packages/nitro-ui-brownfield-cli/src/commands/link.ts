import { join, resolve } from 'node:path'
import { type BrownfieldConfig, type Platform, readBrownfieldConfig } from '../config'
import { type LinkRecord, platformTools } from '../platform'
import type { Slice } from '../ios'
import type { Variant } from '../variant'
import { linksFile, readLinks, recordLink, removeLink } from '../links'
import { packageCommand } from './package'

export const usage = `nuib link [--dev] <native app>
nuib unlink <native app>

nuib link publishes the React project (the current directory, or --project) locally with nuib package, then makes
the native app use that local artifact instead of its published dependency, without editing the native project:

  iOS   adds the local SwiftPM package to the Xcode project's own workspace
        (<App>.xcodeproj/project.xcworkspace/contents.xcworkspacedata): a local package override of the dependency
        with the artifact's name. The project file is not touched. On the command line build with
        -workspace <App>.xcodeproj/project.xcworkspace (-project ignores it); Xcode should honour it too.
  Android  writes one Gradle init script, <Gradle user home>/init.d/nuib-link-<hash>.gradle (GRADLE_USER_HOME, else
        ~/.gradle). It acts only on the build whose root is the app's: there the artifact's module resolves from the
        local Maven repository nuib package wrote (<out>/android/maven), and from no other repository. The app's
        build files are not touched; Gradle and Android Studio pick it up on the next build or sync.

nuib unlink removes exactly what nuib link added. Links are recorded in <project>/.nuib/links.json.

<native app> is the app's directory: iOS, its one .xcodeproj up to two levels below (or the .xcodeproj itself);
Android, the directory with settings.gradle(.kts) or its parent.

Options:
  --dev                     link the dev variant (it tries the dev server http://localhost:<dev.port> at launch)
  --platform ios|android    default: the one platform the brownfield key configures (ios when it configures both)
  --ios-slices <list>       simulator,device (default: both), as nuib package
  --project <dir>           the React project (default: the current directory)
  -h, --help                this text`

export interface LinkOptions {
  project: string
  target: string
  variant: Variant
  /** Undefined: the one platform the brownfield key configures ([linkPlatform]). */
  platform?: Platform
  unlink: boolean
  iosSlices?: Slice[]
  /** Internal (nuib dev ios|android): the process that owns the link and undoes it when it ends. */
  owner?: number
  /** Internal (nuib dev ios|android): the dev server URL the dev variant records (default http://localhost:<dev.port>). */
  devServerUrl?: string
}

export function parseLinkArguments(args: string[], cwd: string, unlink = false): LinkOptions | 'help' {
  let project = cwd
  let variant: Variant = 'release'
  let platform: Platform | undefined
  let iosSlices: Slice[] | undefined
  const targets: string[] = []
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
      case '--dev':
        if (unlink) throw new Error('nuib unlink takes no --dev')
        variant = 'dev'
        break
      case '--platform': {
        const value_ = value()
        if (value_ !== 'ios' && value_ !== 'android') throw new Error(`--platform must be ios or android, got "${value_}"`)
        platform = value_
        break
      }
      case '--ios-slices': {
        const slices = value().split(',')
        for (const slice of slices) if (slice !== 'simulator' && slice !== 'device') throw new Error(`--ios-slices takes simulator and device, got "${slice}"`)
        iosSlices = slices as Slice[]
        break
      }
      case '--project':
        project = resolve(cwd, value())
        break
      default:
        if (argument.startsWith('-')) throw new Error(`Unknown option "${argument}". Run nuib link --help.`)
        targets.push(argument)
    }
  }
  const command = unlink ? 'nuib unlink' : 'nuib link'
  if (targets.length === 0) throw new Error(`${command} needs the native app: ${unlink ? 'nuib unlink' : 'nuib link [--dev]'} <app directory or .xcodeproj>`)
  if (targets.length > 1) throw new Error(`${command} takes one native app, got ${targets.map((target) => `"${target}"`).join(' and ')}`)
  const options: LinkOptions = { project, target: resolve(cwd, targets[0]!), variant, unlink }
  if (platform !== undefined) options.platform = platform
  if (iosSlices !== undefined) options.iosSlices = iosSlices
  return options
}

/** The platform to link: `--platform`, else the one the brownfield key configures; iOS when it configures both. */
export function linkPlatform(config: Pick<BrownfieldConfig, 'ios' | 'android'>, requested: Platform | undefined): Platform {
  if (requested !== undefined) return requested
  return config.android !== undefined && config.ios === undefined ? 'android' : 'ios'
}

export { readLinks }

export async function linkCommand(options: LinkOptions, log: (line: string) => void = console.log): Promise<LinkRecord> {
  const platform = linkPlatform(await readBrownfieldConfig(options.project, []), options.platform)
  const config = await readBrownfieldConfig(options.project, [platform])
  const tools = platformTools(platform)
  log(`nuib link: publishing ${config.name} (${options.variant}) locally`)
  const packaged = await packageCommand(
    {
      project: options.project,
      platform,
      variant: options.variant,
      iosSlices: options.iosSlices ?? ['simulator', 'device'],
      androidAbis: ['arm64-v8a'],
      iosExportList: true,
      // Linking again (or another app) while a link is recorded is what link is for; only a release build is refused.
      allowLinks: true,
      command: 'nuib link',
      ...(options.devServerUrl === undefined ? {} : { devServerUrl: options.devServerUrl }),
    },
    log,
  )
  const artifact = linkedArtifact(packaged.out, platform, config.name)
  const linked = await tools.link({ target: options.target, artifact, name: config.name, variant: options.variant, log })
  const record: LinkRecord = options.owner === undefined ? linked : { ...linked, owner: { command: 'nuib dev', pid: options.owner } }
  await recordLink(options.project, record)
  if (platform === 'ios') {
    log(`nuib link: done. The package ${config.name} of ${record.project} now resolves to ${artifact}.`)
    log(`  build: xcodebuild -workspace ${join(record.project, 'project.xcworkspace')} -scheme <scheme> ... (not -project)`)
  } else {
    log(`nuib link: done. The Gradle build ${record.project} now resolves ${config.name} from ${artifact}.`)
    log(`  build: ./gradlew :app:installDebug (or sync Android Studio); the build prints "nuib link: ... resolves from ..."`)
  }
  log(`  undo: nuib unlink ${options.target}`)
  if (options.variant === 'dev' && options.owner === undefined) {
    log(`  then build and install the app; it loads from the dev server it records (start it with nuib dev) and otherwise from its embedded content`)
  }
  return record
}

/** What `nuib link` points the native app at: iOS, the SwiftPM wrapper package; Android, the local Maven repository. */
export function linkedArtifact(out: string, platform: Platform, name: string): string {
  return platform === 'ios' ? join(out, 'ios', name) : join(out, 'android', 'maven')
}

export async function unlinkCommand(options: LinkOptions, log: (line: string) => void = console.log): Promise<void> {
  const links = await readLinks(options.project)
  const record = links.find((link) => link.target === options.target || link.project === options.target)
  if (record === undefined) {
    throw new Error(`No link for ${options.target} (nuib link records its links in ${linksFile(options.project)})`)
  }
  await platformTools(record.platform).unlink(record, log)
  await removeLink(options.project, record)
}
