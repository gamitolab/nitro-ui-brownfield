import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'

// The library relies on two details of nitro-ui-renderer's iOS sources that are not API. An upgrade of Nitro UI that
// changes either would not fail to build: an open surface would silently stop following light and dark again
// (issue #10). These tests read the installed sources, so they fail at the upgrade.
const renderer = dirname(createRequire(import.meta.url).resolve('nitro-ui-renderer/package.json'))
const source = (file: string) => readFileSync(join(renderer, 'Sources/NitroUIRenderer', file), 'utf8')
const forwarding = readFileSync(resolve(import.meta.dir, '../../facade/AppearanceForwarding.swift'), 'utf8')
const fix = 'update packages/nitro-ui-brownfield/facade/AppearanceForwarding.swift, which posts this notification for the window of a host'

describe("what the library relies on in nitro-ui-renderer's iOS sources", () => {
  test('the notification Nitro UI posts and observes for a light or dark change keeps its name', () => {
    const name = /static let colorSchemeDidChangeNotification = Notification\.Name\("([^"]+)"\)/.exec(source('SplashScreenWindow.swift'))?.[1]
    expect(name, `nitro-ui-renderer no longer declares colorSchemeDidChangeNotification in SplashScreenWindow.swift: ${fix}`).toBeDefined()
    expect(forwarding, `nitro-ui-renderer renamed its notification to ${name}: ${fix}`).toContain(`Notification.Name("${name}")`)
  })

  test('its handler still observes that notification and reads the style from the window it carries', () => {
    const appearance = source('HybridAppearance.swift')
    expect(appearance, `HybridAppearance.swift no longer observes colorSchemeDidChangeNotification: ${fix}`).toContain(
      'forName: SplashScreenWindow.colorSchemeDidChangeNotification',
    )
    expect(appearance, `HybridAppearance.swift no longer reads the window from the notification's object: ${fix}`).toContain(
      'notification.object as! UIWindow',
    )
  })
})
