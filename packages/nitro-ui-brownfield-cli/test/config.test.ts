import { describe, expect, test } from 'bun:test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigError, parseBrownfieldConfig, readBrownfieldConfig } from '../src/config'

const valid = {
  name: 'ShopReact',
  version: '1.2.3',
  ios: { minimum: '16.0' },
  android: { minSdk: 26, group: 'dev.example', artifact: 'shop-react' },
}

describe('brownfield configuration', () => {
  test('accepts a complete key and fills the defaults', () => {
    const config = parseBrownfieldConfig(valid, 'package.json')
    expect(config).toEqual({ ...valid, modules: [] })
  })

  test('keeps the registry as written (it is resolved against the project by its users)', () => {
    expect(parseBrownfieldConfig({ ...valid, registry: '../../build/nuib-registry' }, 'package.json').registry).toBe('../../build/nuib-registry')
  })

  test('a missing key names the key and the file', () => {
    expect(() => parseBrownfieldConfig(undefined, '/app/package.json')).toThrow(
      'No "brownfield" key in /app/package.json. Add one, for example: {"brownfield": {"name": "ShopReact", "version": "0.1.0", "ios": {"minimum": "16.0"}, "android": {"minSdk": 26, "group": "com.example", "artifact": "shop-react"}}}',
    )
  })

  test.each([
    [{ ...valid, name: 'shop react' }, 'brownfield.name must be an identifier (letters, digits, _; starts with a letter), got "shop react"'],
    [{ ...valid, version: '1.2' }, 'brownfield.version must be a semantic version (1.2.3 or 1.2.3-tag), got "1.2"'],
    [{ ...valid, ios: { minimum: '15.0' } }, 'brownfield.ios.minimum must be 16.0 or newer (the library\'s floor), got "15.0"'],
    [{ ...valid, ios: { minimum: 16 } }, 'brownfield.ios.minimum must be a version string such as "16.0", got 16'],
    [{ ...valid, android: { ...valid.android, minSdk: 24 } }, 'brownfield.android.minSdk must be an integer of at least 26 (the engine\'s floor), got 24'],
    [{ ...valid, android: { ...valid.android, group: 'Bad Group' } }, 'brownfield.android.group must be a Maven group such as "com.example", got "Bad Group"'],
    [{ ...valid, android: { ...valid.android, artifact: '' } }, 'brownfield.android.artifact must be a Maven artifact id such as "shop-react", got ""'],
    [{ ...valid, modules: ['networking'] }, 'brownfield.modules: optional module "networking" is not available; this version has none'],
    [{ ...valid, extra: true }, 'brownfield has an unknown key "extra"; known keys: name, version, ios, android, modules, registry, dev, hosts'],
    [{ ...valid, registry: '' }, 'brownfield.registry must be a directory path such as "../../build/nuib-registry", got ""'],
    [{ ...valid, registry: 3 }, 'brownfield.registry must be a directory path such as "../../build/nuib-registry", got 3'],
  ])('rejects %j', (value, message) => {
    expect(() => parseBrownfieldConfig(value, 'package.json')).toThrow(new ConfigError(message))
  })

  test('dev.port and hosts: a host is a path or an object; a path is kept as written', () => {
    const config = parseBrownfieldConfig(
      { ...valid, dev: { port: 8090 }, hosts: { ios: '../ios', android: { path: '../android', module: 'app' } } },
      'package.json',
    )
    expect(config.dev).toEqual({ port: 8090 })
    expect(config.hosts).toEqual({ ios: { path: '../ios' }, android: { path: '../android', module: 'app' } })
    const full = parseBrownfieldConfig({ ...valid, hosts: { ios: { path: 'ios-app', scheme: 'Shop', configuration: 'Debug' } } }, 'package.json')
    expect(full.hosts).toEqual({ ios: { path: 'ios-app', scheme: 'Shop', configuration: 'Debug' } })
  })

  test('without dev and hosts the key parses as before (both optional)', () => {
    const config = parseBrownfieldConfig(valid, 'package.json')
    expect(config.dev).toBeUndefined()
    expect(config.hosts).toBeUndefined()
  })

  test.each([
    [{ ...valid, dev: { port: 80000 } }, 'brownfield.dev.port must be a TCP port (1 to 65535), got 80000'],
    [{ ...valid, dev: { port: '8090' } }, 'brownfield.dev.port must be a TCP port (1 to 65535), got "8090"'],
    [{ ...valid, dev: 8090 }, 'brownfield.dev must be an object such as {"port": 8081}, got 8090'],
    [{ ...valid, dev: { port: 8090, host: 'x' } }, 'brownfield.dev has an unknown key "host"; known keys: port'],
    [{ ...valid, hosts: [] }, 'brownfield.hosts must be an object such as {"ios": "../ios-app", "android": "../android-app"}, got []'],
    [{ ...valid, hosts: { web: 'x' } }, 'brownfield.hosts has an unknown key "web"; known keys: ios, android'],
    [{ ...valid, hosts: { ios: '' } }, 'brownfield.hosts.ios must be a path or an object with "path", got ""'],
    [{ ...valid, hosts: { ios: { scheme: 'Shop' } } }, 'brownfield.hosts.ios.path must be a non-empty path, got undefined'],
    [{ ...valid, hosts: { ios: { path: 'a', target: 'Shop' } } }, 'brownfield.hosts.ios has an unknown key "target"; known keys: path, scheme, configuration'],
    [{ ...valid, hosts: { ios: { path: 'a', scheme: 3 } } }, 'brownfield.hosts.ios.scheme must be a non-empty string, got 3'],
    [{ ...valid, hosts: { android: { path: 'a', applicationId: 'x' } } }, 'brownfield.hosts.android has an unknown key "applicationId"; known keys: path, module'],
    [{ ...valid, hosts: { android: { path: 'a', module: ':app' } } }, 'brownfield.hosts.android.module must be a Gradle module name such as "app", got ":app"'],
  ])('rejects %j', (value, message) => {
    expect(() => parseBrownfieldConfig(value, 'package.json')).toThrow(new ConfigError(message))
  })

  test('a platform section is required only for the platform being packaged', async () => {
    const config = parseBrownfieldConfig({ name: 'ShopReact', version: '0.1.0', ios: { minimum: '16.0' } }, 'p.json')
    expect(config.android).toBeUndefined()
    const directory = await mkdtemp(join(tmpdir(), 'nuib-config-'))
    await writeFile(join(directory, 'package.json'), JSON.stringify({ name: 'app', brownfield: { name: 'ShopReact', version: '0.1.0', ios: { minimum: '16.0' } } }))
    expect((await readBrownfieldConfig(directory, ['ios'])).name).toBe('ShopReact')
    await expect(readBrownfieldConfig(directory, ['android'])).rejects.toThrow(
      `brownfield.android is missing in ${join(directory, 'package.json')}; it is needed to package for android`,
    )
  })

  test('a project without package.json is a clear error', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'nuib-config-'))
    await expect(readBrownfieldConfig(directory, ['ios'])).rejects.toThrow(`No package.json in ${directory}: run nuib in a React project.`)
  })
})
