import type { Channel, Contract, Prop, PropType, Surface } from '../contract'

/**
 * The contract diff of `nuib check` (a change in the React project, its manifest diff, the proposed version): every
 * difference between the previous contract and the current one, classified by what a native call site sees.
 *
 * Positions differ in the generated facade (emit.ts), so some rules depend on where a prop sits:
 * - a surface's props are parameters of `viewController(…)`/`view(…)` (Swift) and `fragment(…)`/`view(…)`
 *   (Kotlin): parameters only, never read back;
 * - a nested object's members are parameters of its `init` / constructor AND public properties (`public var`,
 *   `val`) the app can read;
 * - a literal union is a Swift `enum …: String, CaseIterable` and a Kotlin `enum class`, which native code may
 *   switch over exhaustively.
 *
 * Where the versioning table is silent, the safer reading is taken: a change is breaking when a native call site could stop
 * compiling or change meaning. Those rules have `source: 'decision'`; the table's own rows have `source: 'map'`.
 */
export type Impact = 'breaking' | 'additive'

export type ChangeKind =
  | 'surface-added'
  | 'surface-removed'
  | 'prop-added-optional'
  | 'prop-inserted-optional'
  | 'prop-added-required'
  | 'prop-removed'
  | 'prop-type-changed'
  | 'prop-made-required'
  | 'prop-made-optional'
  | 'props-reordered'
  | 'enum-value-added'
  | 'enum-value-removed'
  | 'enum-values-reordered'
  | 'type-renamed'
  | 'contract-added'
  | 'contract-changed'
  | 'contract-removed'
  | 'artifact-renamed'
  | 'ios-minimum-raised'
  | 'android-coordinate-changed'
  | 'android-min-sdk-raised'
  | 'platform-removed'

export interface Change {
  kind: ChangeKind
  impact: Impact
  /** The surface, absent for artifact-level changes and for changes of a contract (its name is in `detail`). */
  surface?: string
  /** The prop path inside the surface (`address.city`, `tags[]`), absent for surface-level changes. */
  path?: string
  detail: string
  /** `map`: a rule of the versioning table in docs/check.md. `decision`: a rule this command adds where that table is silent. */
  source: 'map' | 'decision'
}

const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)

export function diffContracts(previous: Contract, current: Contract): Change[] {
  const changes: Change[] = []
  const before = new Map(previous.surfaces.map((surface) => [surface.name, surface]))
  const after = new Map(current.surfaces.map((surface) => [surface.name, surface]))
  const names = [...new Set([...before.keys(), ...after.keys()])].sort()
  for (const name of names) {
    const old = before.get(name)
    const now = after.get(name)
    if (old === undefined) {
      changes.push({ kind: 'surface-added', impact: 'additive', surface: name, detail: `new surface "${name}": a new type is available`, source: 'map' })
    } else if (now === undefined) {
      changes.push({ kind: 'surface-removed', impact: 'breaking', surface: name, detail: `surface "${name}" was removed: every use of its type stops compiling`, source: 'map' })
    } else {
      diffProps(old.props, now.props, { surface: name, prefix: '', nested: false, changes })
    }
  }
  changes.push(...diffChannels(previous.channels ?? [], current.channels))
  return changes
}

/**
 * The typed two-way contracts (`channels`), compared by the hash the contract library's generator gives each one. The
 * hash covers the contract's canonical form (members, their kinds, parameters, results and the types they reach), and
 * both sides of a contract are compiled against it: a binary and a bundle with different hashes of one contract do not
 * talk to each other. So any change of a contract is breaking, as is its removal; a new contract breaks nobody. A
 * manifest written before contracts were listed has none.
 */
function diffChannels(previous: Channel[], current: Channel[]): Change[] {
  const changes: Change[] = []
  const before = new Map(previous.map((channel) => [channel.name, channel.hash]))
  const after = new Map(current.map((channel) => [channel.name, channel.hash]))
  for (const name of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const old = before.get(name)
    const now = after.get(name)
    if (old === undefined) {
      changes.push({ kind: 'contract-added', impact: 'additive', detail: `new contract "${name}": a new type is available`, source: 'decision' })
    } else if (now === undefined) {
      changes.push({ kind: 'contract-removed', impact: 'breaking', detail: `contract "${name}" was removed: every use of its types stops compiling`, source: 'decision' })
    } else if (old !== now) {
      changes.push({
        kind: 'contract-changed',
        impact: 'breaking',
        detail: `contract "${name}" changed (hash ${old.slice(0, 12)} → ${now.slice(0, 12)}): native code written or built against the previous contract no longer matches it`,
        source: 'decision',
      })
    }
  }
  return changes
}

interface Scope {
  surface: string
  /** Path of the object whose members these are; empty for a surface's own props. */
  prefix: string
  /** Members of a nested object (public properties), not a surface's parameters. */
  nested: boolean
  changes: Change[]
}

function diffProps(previous: Prop[], current: Prop[], scope: Scope) {
  const { surface, prefix, nested, changes } = scope
  const where = (name: string) => (prefix === '' ? name : `${prefix}.${name}`)
  const owner = prefix === '' ? `surface "${surface}"` : `object "${prefix}"`
  const before = new Map(previous.map((prop) => [prop.name, prop]))
  const after = new Set(current.map((prop) => prop.name))
  // Index of the last prop that already existed: a new prop placed before it shifts an existing position.
  const lastCommon = current.reduce((last, prop, index) => (before.has(prop.name) ? index : last), -1)

  current.forEach((prop, index) => {
    const path = where(prop.name)
    const old = before.get(prop.name)
    if (old === undefined) {
      if (!prop.optional) {
        changes.push({ kind: 'prop-added-required', impact: 'breaking', surface, path, detail: `new required prop "${path}" on ${owner}: every call must pass it`, source: 'map' })
      } else if (index < lastCommon) {
        changes.push({
          kind: 'prop-inserted-optional',
          impact: 'breaking',
          surface,
          path,
          detail: `new optional prop "${path}" inserted before an existing prop of ${owner}: positional Kotlin calls shift`,
          source: 'decision',
        })
      } else {
        changes.push({ kind: 'prop-added-optional', impact: 'additive', surface, path, detail: `new optional prop "${path}" on ${owner}: a parameter with a default`, source: 'map' })
      }
      return
    }
    diffType(old.type, prop.type, path, scope)
    if (old.optional && !prop.optional) {
      changes.push({ kind: 'prop-made-required', impact: 'breaking', surface, path, detail: `"${path}" is now required: calls that omit it stop compiling`, source: 'decision' })
    } else if (!old.optional && prop.optional) {
      changes.push(
        nested
          ? { kind: 'prop-made-optional', impact: 'breaking', surface, path, detail: `"${path}" is now optional: code that reads the property gets an optional`, source: 'decision' }
          : { kind: 'prop-made-optional', impact: 'additive', surface, path, detail: `"${path}" is now optional: the parameter gains a default`, source: 'decision' },
      )
    }
  })
  for (const prop of previous) {
    if (after.has(prop.name)) continue
    const path = where(prop.name)
    changes.push({ kind: 'prop-removed', impact: 'breaking', surface, path, detail: `prop "${path}" was removed from ${owner}: calls that pass it stop compiling`, source: 'decision' })
  }
  const oldOrder = previous.filter((prop) => after.has(prop.name)).map((prop) => prop.name)
  const newOrder = current.filter((prop) => before.has(prop.name)).map((prop) => prop.name)
  if (oldOrder.join(',') !== newOrder.join(',')) {
    changes.push({
      kind: 'props-reordered',
      impact: 'breaking',
      surface,
      path: prefix === '' ? undefined : prefix,
      detail: `props of ${owner} reordered (${oldOrder.join(', ')} → ${newOrder.join(', ')}): Swift labels and positional Kotlin calls follow declaration order`,
      source: 'decision',
    })
  }
}

export function describeType(type: PropType): string {
  switch (type.kind) {
    case 'enum':
      return `enum ${type.name}`
    case 'object':
      return `object ${type.name}`
    case 'array':
      return `array of ${describeType(type.element)}`
    default:
      return type.kind
  }
}

function diffType(previous: PropType, current: PropType, path: string, scope: Scope) {
  const { surface, changes } = scope
  if (previous.kind !== current.kind) {
    changes.push({ kind: 'prop-type-changed', impact: 'breaking', surface, path, detail: `"${path}" changed type: ${describeType(previous)} → ${describeType(current)}`, source: 'map' })
    return
  }
  if (previous.kind === 'array' && current.kind === 'array') {
    diffType(previous.element, current.element, `${path}[]`, scope)
    return
  }
  if ((previous.kind === 'enum' || previous.kind === 'object') && previous.name !== (current as { name: string }).name) {
    const renamed = (current as { name: string }).name
    changes.push({ kind: 'type-renamed', impact: 'breaking', surface, path, detail: `the type of "${path}" is renamed ${previous.name} → ${renamed}: code that names it stops compiling`, source: 'decision' })
  }
  if (previous.kind === 'enum' && current.kind === 'enum') {
    const added = current.values.filter((value) => !previous.values.includes(value))
    const removed = previous.values.filter((value) => !current.values.includes(value))
    const quote = (values: string[]) => values.map((value) => JSON.stringify(value)).join(', ')
    if (added.length > 0) {
      changes.push({
        kind: 'enum-value-added',
        impact: 'breaking',
        surface,
        path,
        detail: `${current.name} gains ${quote(added)}: exhaustive switch (Swift) and when (Kotlin) over it stop compiling`,
        source: 'decision',
      })
    }
    if (removed.length > 0) {
      changes.push({ kind: 'enum-value-removed', impact: 'breaking', surface, path, detail: `${current.name} loses ${quote(removed)}: code that uses the case stops compiling`, source: 'decision' })
    }
    if (added.length === 0 && removed.length === 0 && previous.values.join('\u0000') !== current.values.join('\u0000')) {
      changes.push({
        kind: 'enum-values-reordered',
        impact: 'breaking',
        surface,
        path,
        detail: `${current.name} reordered (${quote(previous.values)} → ${quote(current.values)}): allCases, entries and ordinal change meaning`,
        source: 'decision',
      })
    }
  }
  if (previous.kind === 'object' && current.kind === 'object') {
    diffProps(previous.properties, current.properties, { ...scope, prefix: path, nested: true })
  }
}

/** What the previous manifest says about the artifact's identity and minimums. */
export interface PreviousPackaging {
  name: string
  ios?: { minimum: string }
  android?: { minSdk: number; coordinate: string }
}

/** The same, from the project's current `brownfield` key. */
export interface CurrentPackaging {
  name: string
  ios?: { minimum: string }
  android?: { minSdk: number; group: string; artifact: string }
}

function compareDotted(a: string, b: string): number {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

/**
 * Changes outside the props schema that break a native app all the same: an app whose iOS deployment target or
 * Android minSdk is lower than the artifact's fails when it compiles. A lowered minimum breaks nobody.
 */
export function diffPackaging(previous: PreviousPackaging, current: CurrentPackaging): Change[] {
  const changes: Change[] = []
  if (previous.name !== current.name) {
    changes.push({ kind: 'artifact-renamed', impact: 'breaking', detail: `artifact renamed ${previous.name} → ${current.name}: the module and package the app imports change`, source: 'decision' })
  }
  for (const platform of ['ios', 'android'] as const) {
    if (previous[platform] !== undefined && current[platform] === undefined) {
      changes.push({ kind: 'platform-removed', impact: 'breaking', detail: `the ${platform} artifact is no longer packaged: apps of that platform lose their dependency`, source: 'decision' })
    }
  }
  if (previous.ios !== undefined && current.ios !== undefined && compareDotted(current.ios.minimum, previous.ios.minimum) > 0) {
    changes.push({ kind: 'ios-minimum-raised', impact: 'breaking', detail: `iOS minimum raised ${previous.ios.minimum} → ${current.ios.minimum}: apps with a lower deployment target stop building`, source: 'decision' })
  }
  if (previous.android !== undefined && current.android !== undefined) {
    const before = previous.android.coordinate.split(':').slice(0, 2).join(':')
    const now = `${current.android.group}:${current.android.artifact}`
    if (before !== now) {
      changes.push({ kind: 'android-coordinate-changed', impact: 'breaking', detail: `Maven coordinate moved ${before} → ${now}: the app's dependency line no longer resolves`, source: 'decision' })
    }
    if (current.android.minSdk > previous.android.minSdk) {
      changes.push({ kind: 'android-min-sdk-raised', impact: 'breaking', detail: `minSdk raised ${previous.android.minSdk} → ${current.android.minSdk}: apps with a lower minSdk stop building`, source: 'decision' })
    }
  }
  return changes
}
