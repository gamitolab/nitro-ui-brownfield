// Byte-preserving edits of package.json: a small JSON reader that keeps the position of every member, so entries
// can be added to and removed from `patchedDependencies` as text, leaving every other byte as it was (key order,
// indentation, CRLF, trailing newline). It reads JSON with comments and trailing commas, as Bun does.

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

export interface JsonMember {
  key: string
  keyStart: number
  keyEnd: number
  valueStart: number
  valueEnd: number
  object?: JsonObject
}

export interface JsonObject {
  start: number
  end: number
  members: JsonMember[]
}

export class JsonTextError extends Error {}

export function parseJsonText(text: string): { root: JsonObject; value: Record<string, JsonValue> } {
  let pos = text.charCodeAt(0) === 0xfeff ? 1 : 0
  const fail = (what: string): never => {
    const line = text.slice(0, pos).split('\n').length
    throw new JsonTextError(`${what} at line ${line}`)
  }
  const skip = () => {
    for (;;) {
      const c = text[pos]
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') pos++
      else if (c === '/' && text[pos + 1] === '/') {
        while (pos < text.length && text[pos] !== '\n') pos++
      } else if (c === '/' && text[pos + 1] === '*') {
        const end = text.indexOf('*/', pos + 2)
        if (end < 0) fail('unterminated comment')
        pos = end + 2
      } else return
    }
  }
  const string = (): string => {
    const start = pos
    pos++
    while (pos < text.length && text[pos] !== '"') pos += text[pos] === '\\' ? 2 : 1
    if (pos >= text.length) fail('unterminated string')
    pos++
    return JSON.parse(text.slice(start, pos)) as string
  }
  const value = (): { value: JsonValue; object?: JsonObject } => {
    skip()
    const c = text[pos]
    if (c === '{') {
      const parsed = object()
      return parsed
    }
    if (c === '[') {
      pos++
      const items: JsonValue[] = []
      for (;;) {
        skip()
        if (text[pos] === ']') break
        items.push(value().value)
        skip()
        if (text[pos] === ',') pos++
        else if (text[pos] !== ']') fail('expected , or ]')
      }
      pos++
      return { value: items }
    }
    if (c === '"') return { value: string() }
    const literal = /^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(pos, pos + 64))
    if (literal === null) return fail('unexpected character')
    pos += literal[0].length
    return { value: JSON.parse(literal[0]) as JsonValue }
  }
  const object = (): { value: Record<string, JsonValue>; object: JsonObject } => {
    const start = pos
    pos++
    const members: JsonMember[] = []
    const result: Record<string, JsonValue> = {}
    for (;;) {
      skip()
      if (text[pos] === '}') break
      if (text[pos] !== '"') fail('expected a key')
      const keyStart = pos
      const key = string()
      const keyEnd = pos
      skip()
      if (text[pos] !== ':') fail('expected :')
      pos++
      skip()
      const valueStart = pos
      const parsed = value()
      if (Object.hasOwn(result, key)) fail(`duplicate key "${key}"`)
      result[key] = parsed.value
      members.push({ key, keyStart, keyEnd, valueStart, valueEnd: pos, object: parsed.object })
      skip()
      if (text[pos] === ',') pos++
      else if (text[pos] !== '}') fail('expected , or }')
    }
    pos++
    return { value: result, object: { start, end: pos, members } }
  }
  skip()
  if (text[pos] !== '{') fail('expected an object')
  const parsed = object()
  skip()
  if (pos < text.length) fail('unexpected text after the object')
  return { root: parsed.object, value: parsed.value }
}

const BLOCK = 'patchedDependencies'

const lineIndent = (text: string, at: number) => {
  const lineStart = text.lastIndexOf('\n', at - 1) + 1
  const indent = text.slice(lineStart, at)
  return /^[ \t]*$/.test(indent) ? indent : ''
}

const multiline = (text: string, object: JsonObject) => text.slice(object.start, object.members[0]?.keyStart ?? object.end).includes('\n')

function style(text: string, root: JsonObject) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const first = root.members[0]
  const unit = first !== undefined ? lineIndent(text, first.keyStart) : '  '
  const separator = first !== undefined ? text.slice(first.keyEnd, first.valueStart) : ': '
  return { eol, unit, separator: separator.includes('\n') ? ': ' : separator }
}

export function patchedDependenciesOf(text: string): Record<string, string> {
  const block = parseJsonText(text).value[BLOCK]
  if (block === undefined) return {}
  if (block === null || typeof block !== 'object' || Array.isArray(block)) throw new JsonTextError(`"${BLOCK}" is not an object`)
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(block)) if (typeof value === 'string') result[key] = value
  return result
}

/** Adds entries to `patchedDependencies` (creating the block after the last top-level member when missing). */
export function addEntries(text: string, entries: [string, string][]): { text: string; createdBlock: boolean; emptyBlock?: string } {
  const { root } = parseJsonText(text)
  const { eol, unit, separator } = style(text, root)
  const member = (key: string, value: string) => `${JSON.stringify(key)}${separator}${JSON.stringify(value)}`
  const block = root.members.find((m) => m.key === BLOCK)
  let result: string
  let createdBlock = false
  let emptyBlock: string | undefined
  if (block !== undefined) {
    const object = block.object ?? fail(`"${BLOCK}" is not an object`)
    const last = object.members.at(-1)
    if (last !== undefined) {
      const join = multiline(text, object) ? `,${eol}${lineIndent(text, last.keyStart)}` : ', '
      result = text.slice(0, last.valueEnd) + entries.map(([k, v]) => join + member(k, v)).join('') + text.slice(last.valueEnd)
    } else {
      const outer = lineIndent(text, block.keyStart)
      emptyBlock = text.slice(object.start, object.end)
      const inner = outer + unit
      const body = multiline(text, root) ? `{${eol}${entries.map(([k, v]) => inner + member(k, v)).join(`,${eol}`)}${eol}${outer}}` : `{${entries.map(([k, v]) => member(k, v)).join(', ')}}`
      result = text.slice(0, object.start) + body + text.slice(object.end)
    }
  } else {
    createdBlock = true
    const last = root.members.at(-1)
    const lines = multiline(text, root)
    const body = lines
      ? `${JSON.stringify(BLOCK)}${separator}{${eol}${entries.map(([k, v]) => unit + unit + member(k, v)).join(`,${eol}`)}${eol}${unit}}`
      : `${JSON.stringify(BLOCK)}${separator}{${entries.map(([k, v]) => member(k, v)).join(',')}}`
    if (last !== undefined) {
      result = text.slice(0, last.valueEnd) + (lines ? `,${eol}${unit}` : ',') + body + text.slice(last.valueEnd)
    } else {
      result = text.slice(0, root.start) + (lines ? `{${eol}${unit}${body}${eol}}` : `{${body}}`) + text.slice(root.end)
    }
  }
  check(text, result, Object.fromEntries(entries), [])
  return { text: result, createdBlock, emptyBlock }
}

/**
 * Removes the given keys from `patchedDependencies`. When the block is then empty: `removeBlock` removes it,
 * `emptyBlock` restores the text it had before (for example `{}`).
 */
export function removeEntries(text: string, keys: string[], options: { removeBlock: boolean; emptyBlock?: string }): string {
  let result = text
  for (const key of keys) {
    const { root } = parseJsonText(result)
    const object = root.members.find((m) => m.key === BLOCK)?.object
    if (object === undefined) break
    const index = object.members.findIndex((m) => m.key === key)
    if (index < 0) continue
    if (object.members.length === 1) {
      result = result.slice(0, object.start) + (options.emptyBlock ?? '{}') + result.slice(object.end)
      continue
    }
    result = cut(result, object.members, index)
  }
  const { root } = parseJsonText(result)
  const blockIndex = root.members.findIndex((m) => m.key === BLOCK)
  const block = root.members[blockIndex]
  if (options.removeBlock && block?.object !== undefined && block.object.members.length === 0) {
    result = root.members.length === 1 ? result.slice(0, root.start) + '{}' + result.slice(root.end) : cut(result, root.members, blockIndex)
  }
  check(text, result, {}, keys)
  return result
}

/** Removes members[index] with the comma and whitespace that joined it to its neighbour. */
function cut(text: string, members: JsonMember[], index: number): string {
  if (index > 0) return text.slice(0, members[index - 1]!.valueEnd) + text.slice(members[index]!.valueEnd)
  return text.slice(0, members[0]!.keyStart) + text.slice(members[1]!.keyStart)
}

function fail(message: string): never {
  throw new JsonTextError(message)
}

/** The edit must change only patchedDependencies, by exactly the given additions and removals. */
function check(before: string, after: string, added: Record<string, string>, removed: string[]) {
  const a = parseJsonText(before).value
  const b = parseJsonText(after).value
  const expected = { ...((a[BLOCK] ?? {}) as Record<string, JsonValue>), ...added }
  for (const key of removed) delete expected[key]
  const actual = (b[BLOCK] ?? {}) as Record<string, JsonValue>
  const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y)
  const others = (v: Record<string, JsonValue>) => Object.fromEntries(Object.entries(v).filter(([k]) => k !== BLOCK))
  if (!same(expected, actual) || !same(others(a), others(b))) throw new JsonTextError('the edit of package.json would change more than patchedDependencies')
}
