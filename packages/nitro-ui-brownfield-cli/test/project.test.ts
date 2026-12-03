import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installedNitroUIVersion, requirePreparedPlatform } from '../src/project'

async function installed(packages: Record<string, string>): Promise<string> {
  const project = await mkdtemp(join(tmpdir(), 'nuib-project-'))
  await writeFile(join(project, 'package.json'), '{"name": "app"}')
  for (const [name, version] of Object.entries(packages)) {
    await mkdir(join(project, 'node_modules', name), { recursive: true })
    await writeFile(join(project, 'node_modules', name, 'package.json'), JSON.stringify({ name, version }))
  }
  return project
}

describe('installedNitroUIVersion', () => {
  test("is nitro-ui-runtime's version, resolved through nitro-ui-cli", async () => {
    expect(await installedNitroUIVersion(await installed({ 'nitro-ui-cli': '9.9.9', 'nitro-ui-runtime': '1.2.3-alpha.4' }))).toBe('1.2.3-alpha.4')
  })

  test('throws, naming the package, when it is not installed', async () => {
    await expect(installedNitroUIVersion(await installed({ 'nitro-ui-runtime': '1.0.0' }))).rejects.toThrow(/nitro-ui-cli is not installed/)
  })
})

describe('requirePreparedPlatform', () => {
  test('passes when prepare wrote the platform', async () => {
    const project = await installed({})
    await mkdir(join(project, '.nitro/android'), { recursive: true })
    await writeFile(join(project, '.nitro/android/paths.properties'), '')
    expect(await requirePreparedPlatform(project, 'android')).toBe(join(project, '.nitro/android/paths.properties'))
  })

  test("names app.json's native project when prepare skipped the platform because that directory is missing", async () => {
    const project = await installed({})
    await writeFile(join(project, 'app.json'), JSON.stringify({ name: 'App', ios: { project: '../ios/App.xcodeproj' } }))
    await expect(requirePreparedPlatform(project, 'ios')).rejects.toThrow(
      `nitro-ui prepare did not prepare iOS: it prepares a platform only when app.json's ios.project names an existing directory, and ${join(project, '../ios/App.xcodeproj')} does not exist. Point ios.project at your iOS app's Xcode project (or create that directory), then run nuib package again.`,
    )
    await expect(requirePreparedPlatform(project, 'android')).rejects.toThrow(`app.json's android.project names an existing directory, and ${join(project, 'android')} does not exist`)
  })

  test('keeps the generic message when the directory exists and prepare still wrote nothing', async () => {
    const project = await installed({})
    await mkdir(join(project, 'android'))
    await expect(requirePreparedPlatform(project, 'android')).rejects.toThrow(`The prepared Android configuration is missing at ${join(project, '.nitro/android/paths.properties')}; nitro-ui prepare did not write it.`)
  })
})
