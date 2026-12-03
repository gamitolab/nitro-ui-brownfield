import { describe, expect, test } from 'bun:test'
import type { Change } from '../../src/check/diff'
import { checkVersion, proposeVersion, requiredLevel } from '../../src/check/version'

const change = (impact: Change['impact']): Change => ({ kind: impact === 'breaking' ? 'surface-removed' : 'surface-added', impact, surface: 'A', detail: '', source: 'map' })

describe('required level (major if it breaks, minor if it adds, patch for internal code only)', () => {
  test('breaking → major, additive only → minor, nothing → patch', () => {
    expect(requiredLevel([change('additive'), change('breaking')])).toBe('major')
    expect(requiredLevel([change('additive')])).toBe('minor')
    expect(requiredLevel([])).toBe('patch')
  })
})

describe('proposed version', () => {
  test('1.x and later: major, minor, patch bump the matching position', () => {
    expect(proposeVersion('1.2.3', 'major')).toBe('2.0.0')
    expect(proposeVersion('1.2.3', 'minor')).toBe('1.3.0')
    expect(proposeVersion('1.2.3', 'patch')).toBe('1.2.4')
  })

  test('0.x: a break bumps the minor, anything else the patch (caret convention)', () => {
    expect(proposeVersion('0.1.0', 'major')).toBe('0.2.0')
    expect(proposeVersion('0.1.0', 'minor')).toBe('0.1.1')
    expect(proposeVersion('0.1.0', 'patch')).toBe('0.1.1')
  })

  test('a prerelease tag is dropped: the proposal bumps the core', () => {
    expect(proposeVersion('1.2.3-beta.1', 'minor')).toBe('1.3.0')
  })
})

describe('version policy against the configured version', () => {
  test('a breaking change without a major bump fails', () => {
    const result = checkVersion({ previous: '1.2.3', configured: '1.3.0', level: 'major' })
    expect(result.status).toBe('failed')
    expect(result.proposed).toBe('2.0.0')
    expect(result.messages.join('\n')).toContain('the contract breaks without a major version bump')
  })

  test('the exact bump passes', () => {
    expect(checkVersion({ previous: '1.2.3', configured: '2.0.0', level: 'major' }).status).toBe('ok')
    expect(checkVersion({ previous: '1.2.3', configured: '1.3.0', level: 'minor' }).status).toBe('ok')
    expect(checkVersion({ previous: '1.2.3', configured: '1.2.4', level: 'patch' }).status).toBe('ok')
  })

  test('a bump larger than needed warns', () => {
    const result = checkVersion({ previous: '1.2.3', configured: '2.0.0', level: 'minor' })
    expect(result.status).toBe('warning')
    expect(result.messages.join('\n')).toContain('larger than needed')
  })

  test('an additive change with a patch bump, or no bump, warns (smaller than needed but nothing breaks)', () => {
    expect(checkVersion({ previous: '1.2.3', configured: '1.2.4', level: 'minor' }).status).toBe('warning')
    const same = checkVersion({ previous: '1.2.3', configured: '1.2.3', level: 'patch' })
    expect(same.status).toBe('warning')
    expect(same.messages.join('\n')).toContain('not bumped')
  })

  test('a configured version lower than the previous one fails', () => {
    const result = checkVersion({ previous: '1.2.3', configured: '1.2.0', level: 'patch' })
    expect(result.status).toBe('failed')
    expect(result.actual).toBe('lower')
  })

  test('0.x: a break needs the minor bumped; a patch bump is not enough', () => {
    expect(checkVersion({ previous: '0.1.0', configured: '0.1.1', level: 'major' }).status).toBe('failed')
    expect(checkVersion({ previous: '0.1.0', configured: '0.2.0', level: 'major' }).status).toBe('ok')
    expect(checkVersion({ previous: '0.1.0', configured: '1.0.0', level: 'major' }).status).toBe('ok')
  })

  test('0.x: the failure names the 0.x breaking position', () => {
    const message = checkVersion({ previous: '0.1.0', configured: '0.1.0', level: 'major' }).messages.join('\n')
    expect(message).toContain('the contract breaks without a major version bump (0.x: the minor is the breaking position)')
    expect(message).toContain('needs at least 0.2.0')
  })

  test('0.x: an additive change needs only the patch; a minor bump is larger than needed', () => {
    expect(checkVersion({ previous: '0.1.0', configured: '0.1.1', level: 'minor' }).status).toBe('ok')
    expect(checkVersion({ previous: '0.1.0', configured: '0.2.0', level: 'minor' }).status).toBe('warning')
  })

  test('a prerelease of the needed version counts as that version', () => {
    expect(checkVersion({ previous: '1.2.3', configured: '2.0.0-beta.1', level: 'major' }).status).toBe('ok')
  })
})
