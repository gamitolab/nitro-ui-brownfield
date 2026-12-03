import { deflateRawSync } from 'node:zlib'

/**
 * A minimal zip writer for tests: stored or deflated entries, no zip64, no timestamps. Enough to build an AAR, a jar
 * inside it, or a zipped XCFramework without a real build or a `zip` binary.
 */
export function zip(entries: Record<string, Buffer | string>, method: 'store' | 'deflate' = 'deflate'): Buffer {
  const locals: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const [name, content] of Object.entries(entries)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content)
    const packed = method === 'deflate' ? deflateRawSync(data) : data
    const nameBytes = Buffer.from(name)
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(method === 'deflate' ? 8 : 0, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(packed.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    const header = Buffer.alloc(46)
    header.writeUInt32LE(0x02014b50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(20, 6)
    header.writeUInt16LE(method === 'deflate' ? 8 : 0, 10)
    header.writeUInt32LE(crc, 16)
    header.writeUInt32LE(packed.length, 20)
    header.writeUInt32LE(data.length, 24)
    header.writeUInt16LE(nameBytes.length, 28)
    header.writeUInt32LE(offset, 42)
    locals.push(local, nameBytes, packed)
    central.push(header, nameBytes)
    offset += local.length + nameBytes.length + packed.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(entries).length, 8)
  end.writeUInt16LE(Object.keys(entries).length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff
  for (const byte of data) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** Bytes that look like a binary: a fake ELF header, noise, `text` NUL-terminated in the middle, more noise. */
export function binary(text = '', magic: 'elf' | 'macho' = 'elf'): Buffer {
  const head = magic === 'elf' ? Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]) : Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0, 0, 1])
  const noise = Buffer.from(Array.from({ length: 64 }, (_, index) => (index * 37) % 256))
  return Buffer.concat([head, noise, Buffer.from(text), Buffer.from([0]), noise])
}

/** An absolute home path built from parts, so this public file holds no literal one. */
export function homePath(kind: 'Users' | 'home', ...rest: string[]): string {
  return ['', kind, 'builder', ...rest].join('/')
}
