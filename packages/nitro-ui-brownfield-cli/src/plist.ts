import { readFile } from 'node:fs/promises'

/**
 * Reads the top-level string values of a property list, in JavaScript, so the commands that only read an Info.plist
 * (`nuib publish`, the slice check of `nuib package`) need no macOS tool. Both formats Xcode writes are read: XML
 * (`<?xml ...><plist><dict>`) and binary (`bplist00`). Values that are not strings (numbers, booleans, arrays,
 * dictionaries, data, dates) are left out; nothing nested is read.
 */

export class PlistError extends Error {}

/** The top-level string values of the property list in `bytes`, by key. Throws [PlistError] when it cannot be read. */
export function plistStrings(bytes: Uint8Array): Record<string, string> {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (buffer.subarray(0, 8).toString('latin1') === 'bplist00') return binaryStrings(buffer)
  return xmlStrings(buffer.toString('utf8'))
}

/** The string under `key` at the top level of the property list file `path`, or undefined when it has none. */
export async function readPlistString(path: string, key: string): Promise<string | undefined> {
  return plistStrings(await readFile(path))[key]
}

// XML

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (match, name: string) => {
    if (name.startsWith('#x')) return String.fromCodePoint(Number.parseInt(name.slice(2), 16))
    if (name.startsWith('#')) return String.fromCodePoint(Number.parseInt(name.slice(1), 10))
    const value = ENTITIES[name]
    if (value === undefined) throw new PlistError(`unknown XML entity ${match}`)
    return value
  })
}

interface Tag {
  name: string
  closing: boolean
  empty: boolean
  start: number
  end: number
}

function xmlStrings(text: string): Record<string, string> {
  // Comments, the declaration and the doctype carry no values.
  const source = text.replace(/<!--[\s\S]*?-->/g, (comment) => ' '.repeat(comment.length))
  const tags: Tag[] = []
  for (const match of source.matchAll(/<(\/?)([A-Za-z][\w.-]*)\b[^>]*?(\/?)>/g)) {
    tags.push({ name: match[2]!, closing: match[1] === '/', empty: match[3] === '/', start: match.index, end: match.index + match[0].length })
  }
  const plist = tags.findIndex((tag) => tag.name === 'plist' && !tag.closing)
  if (plist < 0) throw new PlistError('not a property list: no <plist> element')
  const root = tags[plist + 1]
  if (root === undefined || root.closing) throw new PlistError('the <plist> element is empty')
  if (root.name !== 'dict') throw new PlistError(`the top level is <${root.name}>, not <dict>`)
  const strings: Record<string, string> = {}
  if (root.empty) return strings

  // Walks the children of the top-level dict: <key>, then one value, which may nest.
  let index = plist + 2
  const next = () => {
    const tag = tags[index++]
    if (tag === undefined) throw new PlistError('the property list ends inside the top-level <dict>')
    return tag
  }
  /** The text up to the matching closing tag of the simple element `open` (key, string, ...). */
  const textOf = (open: Tag) => {
    if (open.empty) return ''
    const close = next()
    if (!close.closing || close.name !== open.name) throw new PlistError(`<${open.name}> holds an element; it must hold text`)
    const raw = source.slice(open.end, close.start)
    return decodeEntities(raw)
  }
  /** Skips one value: a simple element or a nested <dict> or <array>. */
  const skip = (open: Tag) => {
    if (open.empty) return
    let depth = 1
    while (depth > 0) {
      const tag = next()
      if (tag.empty) continue
      depth += tag.closing ? -1 : 1
    }
  }
  for (;;) {
    const tag = next()
    if (tag.closing) {
      if (tag.name !== 'dict') throw new PlistError(`unexpected </${tag.name}> in the top-level <dict>`)
      return strings
    }
    if (tag.name !== 'key') throw new PlistError(`<${tag.name}> where the top-level <dict> expects a <key>`)
    const key = textOf(tag)
    const value = next()
    if (value.closing) throw new PlistError(`the key ${key} has no value`)
    if (value.name === 'string') strings[key] = textOf(value)
    else skip(value)
  }
}

// Binary (bplist00): a header, the objects, an offset table and a 32-byte trailer.

function binaryStrings(buffer: Buffer): Record<string, string> {
  if (buffer.length < 8 + 32) throw new PlistError('the binary property list is truncated')
  const trailer = buffer.subarray(buffer.length - 32)
  const offsetSize = trailer[6]!
  const referenceSize = trailer[7]!
  const objectCount = readSize(trailer, 8, 8)
  const top = readSize(trailer, 16, 8)
  const tableOffset = readSize(trailer, 24, 8)
  if (offsetSize < 1 || offsetSize > 8 || referenceSize < 1 || referenceSize > 8) throw new PlistError('the binary property list has an invalid trailer')
  if (tableOffset + objectCount * offsetSize > buffer.length - 32 || top >= objectCount) throw new PlistError('the binary property list has an invalid offset table')

  const offsetOf = (object: number) => {
    if (object >= objectCount) throw new PlistError(`the binary property list refers to object ${object} of ${objectCount}`)
    const offset = readSize(buffer, tableOffset + object * offsetSize, offsetSize)
    if (offset < 8 || offset >= tableOffset) throw new PlistError('the binary property list has an object outside its object table')
    return offset
  }
  /** The marker's type nibble, the object's length and where its content starts. */
  const header = (offset: number) => {
    const marker = buffer[offset]!
    const type = marker >> 4
    let length = marker & 0x0f
    let start = offset + 1
    if (length === 0x0f && type !== 0x0 && type !== 0x1 && type !== 0x2 && type !== 0x3) {
      const sizeMarker = buffer[start]!
      if (sizeMarker >> 4 !== 0x1) throw new PlistError('the binary property list has an invalid length')
      const bytes = 1 << (sizeMarker & 0x0f)
      length = readSize(buffer, start + 1, bytes)
      start += 1 + bytes
    }
    return { type, length, start }
  }
  const stringAt = (object: number): string | undefined => {
    const { type, length, start } = header(offsetOf(object))
    if (type === 0x5) return buffer.toString('latin1', start, start + length)
    if (type === 0x6) {
      const utf16 = Buffer.from(buffer.subarray(start, start + length * 2))
      utf16.swap16()
      return utf16.toString('utf16le')
    }
    return undefined
  }

  const root = header(offsetOf(top))
  if (root.type !== 0xd) throw new PlistError('the top level of the binary property list is not a dictionary')
  const strings: Record<string, string> = {}
  for (let index = 0; index < root.length; index++) {
    const keyObject = readSize(buffer, root.start + index * referenceSize, referenceSize)
    const valueObject = readSize(buffer, root.start + (root.length + index) * referenceSize, referenceSize)
    const key = stringAt(keyObject)
    if (key === undefined) throw new PlistError('the binary property list has a key that is not a string')
    const value = stringAt(valueObject)
    if (value !== undefined) strings[key] = value
  }
  return strings
}

/** An unsigned big-endian integer of `bytes` bytes; refuses one past Number.MAX_SAFE_INTEGER. */
function readSize(buffer: Buffer, offset: number, bytes: number): number {
  if (offset + bytes > buffer.length) throw new PlistError('the binary property list is truncated')
  let value = 0n
  for (let index = 0; index < bytes; index++) value = (value << 8n) | BigInt(buffer[offset + index]!)
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new PlistError('the binary property list has an integer too large to read')
  return Number(value)
}
