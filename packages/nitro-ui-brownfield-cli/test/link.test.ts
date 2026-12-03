import { describe, expect, test } from 'bun:test'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { linkedArtifact, linkPlatform, parseLinkArguments, readLinks } from '../src/commands/link'
import { addOverride, DEFAULT_WORKSPACE, findXcodeProject, iosTools, packageReferences, removeOverride } from '../src/platform/ios'

describe('nuib link arguments', () => {
  test('a target path, release by default, --dev for the dev variant', () => {
    expect(parseLinkArguments(['../native-app'], '/react')).toEqual({ project: '/react', target: '/native-app', variant: 'release', unlink: false })
    expect(parseLinkArguments(['--platform', 'android', '../native-app'], '/react')).toMatchObject({ platform: 'android' })
    expect(parseLinkArguments(['--dev', 'App.xcodeproj'], '/react')).toMatchObject({ target: '/react/App.xcodeproj', variant: 'dev' })
  })

  test('without --platform: the one platform the brownfield key configures, iOS when it configures both', () => {
    expect(linkPlatform({ android: { minSdk: 26, group: 'g', artifact: 'a' } }, undefined)).toBe('android')
    expect(linkPlatform({ ios: { minimum: '16.0' } }, undefined)).toBe('ios')
    expect(linkPlatform({ ios: { minimum: '16.0' }, android: { minSdk: 26, group: 'g', artifact: 'a' } }, undefined)).toBe('ios')
    expect(linkPlatform({ ios: { minimum: '16.0' } }, 'android')).toBe('android')
  })

  test('nuib unlink takes the same target', () => {
    expect(parseLinkArguments(['../native-app'], '/react', true)).toMatchObject({ target: '/native-app', unlink: true })
  })

  test('rejects a missing or extra target and unknown options', () => {
    expect(() => parseLinkArguments([], '/react')).toThrow('nuib link needs the native app: nuib link [--dev] <app directory or .xcodeproj>')
    expect(() => parseLinkArguments(['a', 'b'], '/react')).toThrow('nuib link takes one native app, got "a" and "b"')
    expect(() => parseLinkArguments(['--dev', 'a'], '/react', true)).toThrow('nuib unlink takes no --dev')
    expect(() => parseLinkArguments(['--fast', 'a'], '/react')).toThrow('Unknown option "--fast". Run nuib link --help.')
  })
})

const pbxproj = `
/* Begin XCLocalSwiftPackageReference section */
		A1 /* XCLocalSwiftPackageReference "../../host-ios/.nuib/out/ios/HostUI" */ = {
			isa = XCLocalSwiftPackageReference;
			relativePath = "../../host-ios/.nuib/out/ios/HostUI";
		};
/* End XCLocalSwiftPackageReference section */
/* Begin XCRemoteSwiftPackageReference section */
		B2 /* XCRemoteSwiftPackageReference "Other" */ = {
			isa = XCRemoteSwiftPackageReference;
			repositoryURL = "https://example.com/acme/Other-Kit.git";
			requirement = { kind = upToNextMajorVersion; minimumVersion = 1.0.0; };
		};
/* End XCRemoteSwiftPackageReference section */
`

describe('nuib link on iOS: the override', () => {
  test('reads the package identities the project depends on, local and remote', () => {
    expect(packageReferences(pbxproj)).toEqual([
      { kind: 'local', location: '../../host-ios/.nuib/out/ios/HostUI', identity: 'hostui' },
      { kind: 'remote', location: 'https://example.com/acme/Other-Kit.git', identity: 'other-kit' },
    ])
  })

  test('adds the local package to the workspace, replacing an earlier override of the same package', () => {
    const once = addOverride(null, '/out/ios/HostUI')
    expect(once).toBe(`${DEFAULT_WORKSPACE.replace('</Workspace>', '   <FileRef\n      location = "absolute:/out/ios/HostUI">\n   </FileRef>\n</Workspace>')}`)
    const again = addOverride(once, '/out-dev/ios/HostUI')
    expect(again).toContain('absolute:/out-dev/ios/HostUI')
    expect(again).not.toContain('absolute:/out/ios/HostUI"')
    expect(again.match(/<FileRef/g)?.length).toBe(2)
  })

  test('keeps whatever else the workspace holds, and removing the override gives it back unchanged', () => {
    const existing = DEFAULT_WORKSPACE.replace('</Workspace>', '   <FileRef\n      location = "group:Tools/Lint">\n   </FileRef>\n</Workspace>')
    const linked = addOverride(existing, '/out/ios/HostUI')
    expect(linked).toContain('group:Tools/Lint')
    expect(removeOverride(linked, '/out/ios/HostUI')).toBe(existing)
  })

  test('finds the one Xcode project of an app directory', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nuib-link-find-'))
    try {
      await mkdir(join(root, 'ios/App.xcodeproj'), { recursive: true })
      await mkdir(join(root, 'node_modules/x/Other.xcodeproj'), { recursive: true })
      expect(await findXcodeProject(root)).toBe(join(root, 'ios/App.xcodeproj'))
      expect(await findXcodeProject(join(root, 'ios/App.xcodeproj'))).toBe(join(root, 'ios/App.xcodeproj'))
      await mkdir(join(root, 'Second.xcodeproj'))
      await expect(findXcodeProject(root)).rejects.toThrow('2 Xcode projects under')
      await expect(findXcodeProject(join(root, 'missing'))).rejects.toThrow('No Xcode project at')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('nuib link and unlink on iOS: what changes on disk', () => {
  test('link writes only the project workspace, never the project file; unlink removes what link added', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nuib-link-'))
    const project = join(root, 'App.xcodeproj')
    const contents = join(project, 'project.xcworkspace/contents.xcworkspacedata')
    try {
      await mkdir(project, { recursive: true })
      await writeFile(join(project, 'project.pbxproj'), pbxproj)
      const tools = iosTools(async () => '')
      const record = await tools.link({ target: root, artifact: '/out-dev/ios/HostUI', name: 'HostUI', variant: 'dev', log: () => {} })
      expect(record).toEqual({ platform: 'ios', target: root, project, file: contents, created: true, artifact: '/out-dev/ios/HostUI', variant: 'dev' })
      expect(await readFile(join(project, 'project.pbxproj'), 'utf8')).toBe(pbxproj)
      expect(await readFile(contents, 'utf8')).toContain('location = "absolute:/out-dev/ios/HostUI"')

      await tools.unlink(record, () => {})
      expect(await Bun.file(contents).exists()).toBe(false)
      expect(await readFile(join(project, 'project.pbxproj'), 'utf8')).toBe(pbxproj)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('link warns when the workspace file it edits is tracked by git; nothing else changes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nuib-link-git-'))
    try {
      await mkdir(join(root, 'App.xcodeproj'), { recursive: true })
      await writeFile(join(root, 'App.xcodeproj/project.pbxproj'), pbxproj)
      const lines: string[] = []
      const commands: string[][] = []
      const tracked = iosTools(async (command) => (commands.push(command), ''))
      const record = await tracked.link({ target: root, artifact: '/out-dev/ios/HostUI', name: 'HostUI', variant: 'dev', log: (line) => lines.push(line) })
      const contents = join(root, 'App.xcodeproj/project.xcworkspace/contents.xcworkspacedata')
      expect(commands).toContainEqual(['git', '-C', join(root, 'App.xcodeproj/project.xcworkspace'), 'ls-files', '--error-unmatch', contents])
      expect(lines.join('\n')).toContain(`warning: ${contents} is tracked by git. While linked it points at /out-dev/ios/HostUI, a path on this machine: do not commit it (nuib unlink restores it).`)
      await tracked.unlink(record, () => {})

      const quiet: string[] = []
      const untracked = iosTools(async (command) => {
        if (command[0] === 'git') throw new Error('error: pathspec did not match any file(s) known to git')
        return ''
      })
      await untracked.link({ target: root, artifact: '/out-dev/ios/HostUI', name: 'HostUI', variant: 'dev', log: (line) => quiet.push(line) })
      expect(quiet.join('\n')).not.toContain('warning')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('a project that does not depend on the artifact is refused', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nuib-link-none-'))
    try {
      await mkdir(join(root, 'App.xcodeproj'), { recursive: true })
      await writeFile(join(root, 'App.xcodeproj/project.pbxproj'), '')
      await expect(
        iosTools(async () => '').link({ target: root, artifact: '/out/ios/ShopReact', name: 'ShopReact', variant: 'release', log: () => {} }),
      ).rejects.toThrow('App.xcodeproj has no Swift package dependency named ShopReact: add the published package to the app first, then link')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  test('the React project remembers its links for unlink', async () => {
    const react = await mkdtemp(join(tmpdir(), 'nuib-links-'))
    try {
      expect(await readLinks(react)).toEqual([])
    } finally {
      await rm(react, { recursive: true, force: true })
    }
  })
})

describe('nuib link: what each platform points the app at', () => {
  test('iOS the SwiftPM wrapper package, Android the local Maven repository', () => {
    expect(linkedArtifact('/react/.nuib/out-dev', 'ios', 'ShopReact')).toBe('/react/.nuib/out-dev/ios/ShopReact')
    expect(linkedArtifact('/react/.nuib/out-dev', 'android', 'ShopReact')).toBe('/react/.nuib/out-dev/android/maven')
  })
})
