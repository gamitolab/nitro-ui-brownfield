import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * The `brownfield` key of the React project's package.json: the one source of packaging configuration.
 *
 *   "brownfield": {
 *     "name": "ShopReact",                       // SwiftPM package and product name of the iOS artifact
 *     "version": "0.1.0",                        // artifact version (Maven version, manifest)
 *     "ios": { "minimum": "16.0" },              // deployment target of the XCFramework
 *     "android": { "minSdk": 26, "group": "com.example", "artifact": "shop-react" },
 *     "modules": [],                             // optional engine modules (none available yet)
 *     "registry": "../../build/nuib-registry",    // optional: the local registry of nuib publish, relative to the project
 *     "dev": { "port": 8081 },                   // optional: the dev server port (nuib dev, the dev artifact's URL)
 *     "hosts": {                                 // optional: the native apps nuib dev ios|android open
 *       "ios": "../ios-app",                     //   a path, or {"path", "scheme"?, "configuration"?}
 *       "android": "../android-app"              //   a path, or {"path", "module"?} (module "app" by default)
 *     }
 *   }
 */
export type Platform = 'ios' | 'android'

export interface BrownfieldConfig {
  name: string
  version: string
  ios?: { minimum: string }
  android?: { minSdk: number; group: string; artifact: string }
  modules: string[]
  /** The local registry directory of `nuib publish` and `nuib check`, as written (relative to the project). */
  registry?: string
  /** `dev.port`: the dev server port; nuib dev serves on it and the dev artifact records `http://localhost:<port>`. */
  dev?: { port: number }
  /** The native apps `nuib dev ios|android` build and open; paths as written (relative to the project). */
  hosts?: { ios?: IosHost; android?: AndroidHost }
}

export interface IosHost {
  /** The app's directory or its `.xcodeproj`. */
  path: string
  /** Needed when the project has more than one scheme. */
  scheme?: string
  /** The build configuration (nuib dev uses Debug when absent). */
  configuration?: string
}

export interface AndroidHost {
  /** The app's Gradle build directory (with settings.gradle(.kts)) or its parent. */
  path: string
  /** The application module (nuib dev uses "app" when absent). */
  module?: string
}

/** The dev server port when `dev.port` is absent. */
export const DEFAULT_DEV_PORT = 8081

export class ConfigError extends Error {
  override name = 'ConfigError'
}

/** The library's floors: the facade and core declare iOS 16, the engine's Gradle build minSdk 26. */
export const IOS_FLOOR = '16.0'
export const ANDROID_FLOOR = 26
/** Optional engine modules a project may turn on. None yet: networking is always in the engine. */
export const OPTIONAL_MODULES: readonly string[] = []

const KNOWN_KEYS = ['name', 'version', 'ios', 'android', 'modules', 'registry', 'dev', 'hosts']
const EXAMPLE =
  '{"brownfield": {"name": "ShopReact", "version": "0.1.0", "ios": {"minimum": "16.0"}, "android": {"minSdk": 26, "group": "com.example", "artifact": "shop-react"}}}'

const show = (value: unknown) => JSON.stringify(value)
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

export function parseBrownfieldConfig(value: unknown, file: string): BrownfieldConfig {
  if (value === undefined) throw new ConfigError(`No "brownfield" key in ${file}. Add one, for example: ${EXAMPLE}`)
  if (!isObject(value)) throw new ConfigError(`brownfield in ${file} must be an object, got ${show(value)}`)
  for (const key of Object.keys(value)) {
    if (!KNOWN_KEYS.includes(key)) throw new ConfigError(`brownfield has an unknown key "${key}"; known keys: ${KNOWN_KEYS.join(', ')}`)
  }
  const { name, version, ios, android, modules = [], registry, dev, hosts } = value
  if (typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
    throw new ConfigError(`brownfield.name must be an identifier (letters, digits, _; starts with a letter), got ${show(name)}`)
  }
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new ConfigError(`brownfield.version must be a semantic version (1.2.3 or 1.2.3-tag), got ${show(version)}`)
  }
  const config: BrownfieldConfig = { name, version, modules: [] }
  if (ios !== undefined) {
    if (!isObject(ios)) throw new ConfigError(`brownfield.ios must be an object such as {"minimum": "16.0"}, got ${show(ios)}`)
    const minimum = ios.minimum
    if (typeof minimum !== 'string' || !/^\d+(\.\d+){0,2}$/.test(minimum)) {
      throw new ConfigError(`brownfield.ios.minimum must be a version string such as "16.0", got ${show(minimum)}`)
    }
    if (compareVersions(minimum, IOS_FLOOR) < 0) {
      throw new ConfigError(`brownfield.ios.minimum must be ${IOS_FLOOR} or newer (the library's floor), got ${show(minimum)}`)
    }
    config.ios = { minimum }
  }
  if (android !== undefined) {
    if (!isObject(android)) throw new ConfigError(`brownfield.android must be an object, got ${show(android)}`)
    const { minSdk, group, artifact } = android
    if (typeof minSdk !== 'number' || !Number.isInteger(minSdk) || minSdk < ANDROID_FLOOR) {
      throw new ConfigError(`brownfield.android.minSdk must be an integer of at least ${ANDROID_FLOOR} (the engine's floor), got ${show(minSdk)}`)
    }
    if (typeof group !== 'string' || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/.test(group)) {
      throw new ConfigError(`brownfield.android.group must be a Maven group such as "com.example", got ${show(group)}`)
    }
    if (typeof artifact !== 'string' || !/^[a-z][a-z0-9_.-]*$/.test(artifact)) {
      throw new ConfigError(`brownfield.android.artifact must be a Maven artifact id such as "shop-react", got ${show(artifact)}`)
    }
    config.android = { minSdk, group, artifact }
  }
  if (!Array.isArray(modules) || modules.some((module) => typeof module !== 'string')) {
    throw new ConfigError(`brownfield.modules must be a list of module names, got ${show(modules)}`)
  }
  for (const module of modules as string[]) {
    if (!OPTIONAL_MODULES.includes(module)) {
      const available = OPTIONAL_MODULES.length === 0 ? 'this version has none' : `available: ${OPTIONAL_MODULES.join(', ')}`
      throw new ConfigError(`brownfield.modules: optional module "${module}" is not available; ${available}`)
    }
  }
  config.modules = modules as string[]
  if (registry !== undefined) {
    if (typeof registry !== 'string' || registry.trim() === '') throw new ConfigError(`brownfield.registry must be a directory path such as "../../build/nuib-registry", got ${show(registry)}`)
    config.registry = registry
  }
  if (dev !== undefined) {
    if (!isObject(dev)) throw new ConfigError(`brownfield.dev must be an object such as {"port": 8081}, got ${show(dev)}`)
    unknownKeys(dev, 'brownfield.dev', ['port'])
    const port = dev.port
    if (port !== undefined) {
      if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
        throw new ConfigError(`brownfield.dev.port must be a TCP port (1 to 65535), got ${show(port)}`)
      }
      config.dev = { port }
    }
  }
  if (hosts !== undefined) {
    if (!isObject(hosts)) throw new ConfigError(`brownfield.hosts must be an object such as {"ios": "../ios-app", "android": "../android-app"}, got ${show(hosts)}`)
    unknownKeys(hosts, 'brownfield.hosts', ['ios', 'android'])
    config.hosts = {}
    if (hosts.ios !== undefined) {
      const host = parseHost(hosts.ios, 'brownfield.hosts.ios', ['path', 'scheme', 'configuration'])
      for (const key of ['scheme', 'configuration']) {
        if (host[key] !== undefined && (typeof host[key] !== 'string' || host[key] === '')) {
          throw new ConfigError(`brownfield.hosts.ios.${key} must be a non-empty string, got ${show(host[key])}`)
        }
      }
      config.hosts.ios = host as unknown as IosHost
    }
    if (hosts.android !== undefined) {
      const host = parseHost(hosts.android, 'brownfield.hosts.android', ['path', 'module'])
      if (host.module !== undefined && (typeof host.module !== 'string' || !/^[A-Za-z0-9_-]+(:[A-Za-z0-9_-]+)*$/.test(host.module))) {
        throw new ConfigError(`brownfield.hosts.android.module must be a Gradle module name such as "app", got ${show(host.module)}`)
      }
      config.hosts.android = host as unknown as AndroidHost
    }
  }
  return config
}

function unknownKeys(value: Record<string, unknown>, field: string, known: string[]): void {
  for (const key of Object.keys(value)) {
    if (!known.includes(key)) throw new ConfigError(`${field} has an unknown key "${key}"; known keys: ${known.join(', ')}`)
  }
}

/** A host: a path, or an object with `path` and the given optional keys. */
function parseHost(value: unknown, field: string, known: string[]): Record<string, unknown> {
  if (typeof value === 'string') {
    if (value.trim() === '') throw new ConfigError(`${field} must be a path or an object with "path", got ${show(value)}`)
    return { path: value }
  }
  if (!isObject(value)) throw new ConfigError(`${field} must be a path or an object with "path", got ${show(value)}`)
  unknownKeys(value, field, known)
  if (typeof value.path !== 'string' || value.path.trim() === '') throw new ConfigError(`${field}.path must be a non-empty path, got ${show(value.path)}`)
  const host: Record<string, unknown> = {}
  for (const key of known) if (value[key] !== undefined) host[key] = value[key]
  return host
}

/** Reads and validates the key; a platform being packaged must have its section. */
export async function readBrownfieldConfig(project: string, platforms: Platform[]): Promise<BrownfieldConfig> {
  const file = join(project, 'package.json')
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch {
    throw new ConfigError(`No package.json in ${project}: run nuib in a React project.`)
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (error) {
    throw new ConfigError(`${file} is not valid JSON: ${(error as Error).message}`)
  }
  const config = parseBrownfieldConfig(isObject(json) ? json.brownfield : undefined, file)
  for (const platform of platforms) {
    if (config[platform] === undefined) throw new ConfigError(`brownfield.${platform} is missing in ${file}; it is needed to package for ${platform}`)
  }
  return config
}
