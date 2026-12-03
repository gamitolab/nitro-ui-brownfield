import type { Change } from './diff'

/**
 * Version proposal and policy: the version is proposed from the manifest diff (major for a breaking change, minor for
 * an additive one, patch for internal code only); a breaking change without a major bump fails the check.
 *
 * 0.x follows the caret convention (npm, Cargo): while the major is 0, the minor is the breaking position and the
 * patch covers everything else. So 0.1.0 + break → 0.2.0, 0.1.0 + additive or internal → 0.1.1. Leaving 0.x (1.0.0)
 * always satisfies a break. A prerelease tag (`-beta.1`) is ignored when comparing: `2.0.0-beta.1` counts as 2.0.0.
 */
export type Level = 'major' | 'minor' | 'patch'
export type Bump = Level | 'none' | 'lower'

interface Parsed {
  major: number
  minor: number
  patch: number
  prerelease?: string
}

export function parseVersion(version: string): Parsed {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(version)
  if (match === null) throw new Error(`"${version}" is not a semantic version (1.2.3 or 1.2.3-tag)`)
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), prerelease: match[4] }
}

export function requiredLevel(changes: Change[]): Level {
  if (changes.some((change) => change.impact === 'breaking')) return 'major'
  if (changes.some((change) => change.impact === 'additive')) return 'minor'
  return 'patch'
}

export function proposeVersion(previous: string, level: Level): string {
  const { major, minor, patch } = parseVersion(previous)
  if (major === 0) return level === 'major' ? `0.${minor + 1}.0` : `0.${minor}.${patch + 1}`
  if (level === 'major') return `${major + 1}.0.0`
  if (level === 'minor') return `${major}.${minor + 1}.0`
  return `${major}.${minor}.${patch + 1}`
}

/** Which position changed from `previous` to `configured` (cores only), or none, or lower. */
export function bumpBetween(previous: string, configured: string): Bump {
  const a = parseVersion(previous)
  const b = parseVersion(configured)
  for (const [position, level] of [['major', 'major'], ['minor', 'minor'], ['patch', 'patch']] as const) {
    if (b[position] > a[position]) return level
    if (b[position] < a[position]) return 'lower'
  }
  return 'none'
}

/**
 * How much compatibility a bump announces, on one scale for 1.x and 0.x: 3 = may break, 2 = may add, 1 = internal.
 * In 0.x a minor bump may break and a patch bump may add (caret convention).
 */
function announced(previous: string, bump: Bump): number {
  if (bump === 'none' || bump === 'lower') return 0
  if (parseVersion(previous).major === 0) return bump === 'patch' ? 2 : 3
  return bump === 'major' ? 3 : bump === 'minor' ? 2 : 1
}

function needed(previous: string, level: Level): number {
  if (parseVersion(previous).major === 0) return level === 'major' ? 3 : 2
  return level === 'major' ? 3 : level === 'minor' ? 2 : 1
}

export interface VersionCheck {
  status: 'ok' | 'warning' | 'failed'
  previous: string
  configured: string
  level: Level
  proposed: string
  actual: Bump
  messages: string[]
}

export function checkVersion(input: { previous: string; configured: string; level: Level }): VersionCheck {
  const { previous, configured, level } = input
  const proposed = proposeVersion(previous, level)
  const actual = bumpBetween(previous, configured)
  const result: VersionCheck = { status: 'ok', previous, configured, level, proposed, actual, messages: [] }
  const fail = (message: string) => {
    result.status = 'failed'
    result.messages.push(message)
  }
  const warn = (message: string) => {
    if (result.status === 'ok') result.status = 'warning'
    result.messages.push(message)
  }
  if (actual === 'lower') {
    fail(`the configured version ${configured} is lower than the previous version ${previous}`)
    return result
  }
  const have = announced(previous, actual)
  const need = needed(previous, level)
  if (have < need) {
    const zero = parseVersion(previous).major === 0 ? ' (0.x: the minor is the breaking position)' : ''
    if (level === 'major') fail(`the contract breaks without a major version bump${zero}: configured ${configured}, previous ${previous}, needs at least ${proposed}`)
    else if (actual === 'none') warn(`the version is not bumped: configured ${configured} equals the previous version; proposed ${proposed}`)
    else warn(`the bump is smaller than needed for a ${level} change: configured ${configured}, proposed ${proposed}`)
  } else if (have > need) {
    warn(`the bump is larger than needed: configured ${configured}, a ${level} change needs only ${proposed}`)
  }
  return result
}
