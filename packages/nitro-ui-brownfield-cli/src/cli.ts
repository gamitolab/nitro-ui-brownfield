#!/usr/bin/env node
// nuib: build tools for Nitro UI Brownfield. One module per command under commands/; config, hashing, the
// manifest and the caches are shared modules; platform-specific dev and link steps live behind one interface in
// platform/ (ios.ts, android.ts).
import { ConfigError, readBrownfieldConfig } from './config'
import { checkCommand, parseCheckArguments, usage as checkUsage } from './commands/check'
import { devCommand, parseDevArguments, usage as devUsage } from './commands/dev'
import { linkCommand, linkPlatform, parseLinkArguments, unlinkCommand, usage as linkUsage } from './commands/link'
import { packageCommand, packagePlan, packagePlatforms, parsePackageArguments, usage as packageUsage } from './commands/package'
import { parsePublishArguments, publishCommand, usage as publishUsage } from './commands/publish'
import { patchesCommand } from './patches/commands'
import { bunRequired, cliVersion, macOSRequired } from './runtime'

const help = `nuib <command> [options]

Commands:
  dev       nuib dev: start the dev server. nuib dev ios / nuib dev android: open the host app (brownfield.hosts)
            with the React project live in it; --viewer opens the viewer instead
  package   package the React project as an XCFramework (SwiftPM) and an AAR (local Maven), with manifest.json
            (--variant release|dev)
  check     check the project on every pull request: types, contract, diff against the previous manifest, version,
            size; never builds (the last published manifest of the registry, or --against <manifest.json>; --json)
  publish   publish the packaged artifacts, manifest, symbols, source maps and size report as one version in a local
            registry directory (--registry <dir>, --force); refuses a version the check policy rejects
  patches   apply, verify or undo the Nitro UI patch set in this app (install|verify|undo|status); Bun only

Advanced (docs/advanced.md):
  link      publish locally and make a native app use the local artifact (--dev for the dev variant)
  unlink    undo link

Run nuib <command> --help for its options. nuib --version prints the version.`

async function main(args: string[]): Promise<number> {
  const [command, ...rest] = args
  if (command === undefined || command === '-h' || command === '--help' || command === 'help') {
    console.log(help)
    return command === undefined ? 1 : 0
  }
  if (command === '-v' || command === '--version' || command === 'version') {
    console.log(await cliVersion())
    return 0
  }
  if (command === 'package') {
    const options = parsePackageArguments(rest, process.cwd())
    if (options === 'help') {
      console.log(packageUsage)
      return 0
    }
    if (bunRequired(command)) return 1
    const { platforms } = await packagePlatforms(options)
    if (macOSRequired('nuib package', platforms, platforms.includes('android') ? 'nuib package --platform android' : undefined)) return 1
    if (options.plan === true) {
      // Progress lines go to stderr, so stdout is the JSON document alone.
      console.log(JSON.stringify(await packagePlan(options), null, 2))
      return 0
    }
    await packageCommand(options)
    return 0
  }
  if (command === 'dev') {
    const options = parseDevArguments(rest, process.cwd())
    if (options === 'help') {
      console.log(devUsage)
      return 0
    }
    if (bunRequired(command)) return 1
    if (options.platform !== undefined && macOSRequired(`nuib dev ${options.platform}`, [options.platform], 'nuib dev (the dev server) and nuib dev android')) return 1
    return await devCommand(options)
  }
  if (command === 'link' || command === 'unlink') {
    const options = parseLinkArguments(rest, process.cwd(), command === 'unlink')
    if (options === 'help') {
      console.log(linkUsage)
      return 0
    }
    if (bunRequired(command)) return 1
    if (command === 'link') {
      const platform = linkPlatform(await readBrownfieldConfig(options.project, []), options.platform)
      if (macOSRequired('nuib link', [platform], 'nuib link --platform android')) return 1
    }
    await (command === 'link' ? linkCommand(options) : unlinkCommand(options))
    return 0
  }
  if (command === 'check') {
    const options = parseCheckArguments(rest, process.cwd())
    if (options === 'help') {
      console.log(checkUsage)
      return 0
    }
    if (bunRequired(command)) return 1
    return await checkCommand(options)
  }
  if (command === 'publish') {
    const options = parsePublishArguments(rest, process.cwd())
    if (options === 'help') {
      console.log(publishUsage)
      return 0
    }
    if (bunRequired(command)) return 1
    await publishCommand(options)
    return 0
  }
  // patchesCommand prints its own usage and messages and returns its exit code; it throws nothing expected.
  if (command === 'patches') return bunRequired(command) ? 1 : await patchesCommand(rest, process.cwd())
  console.error(`nuib: unknown command "${command}"\n\n${help}`)
  return 2
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (error) {
  console.error(error instanceof ConfigError ? `nuib: ${error.message}` : `nuib: ${(error as Error).message}`)
  process.exitCode = 1
}
