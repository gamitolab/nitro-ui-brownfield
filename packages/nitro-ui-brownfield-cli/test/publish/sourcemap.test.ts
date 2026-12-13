import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodeMappings, originalFile, originalPosition, readBundlerMap } from '../../src/publish/sourcemap'

describe('reading the bytecode source map', () => {
  test('decodes VLQ mappings into absolute segments per generated line', () => {
    expect(decodeMappings('AAAA,EAAE;AACA,gBAAgB')).toEqual([
      [
        [0, 0, 0, 0],
        [2, 0, 0, 2],
      ],
      [
        [0, 0, 1, 2],
        [16, 0, 1, 18],
      ],
    ])
  })

  test('a frame main.hbc:1:<offset> maps to the last segment at or before the offset', () => {
    const map = { sources: ['main.js'], mappings: 'AAAA,EAAE,gBAAgB' }
    expect(originalPosition(map, 1, 0)).toEqual({ source: 'main.js', line: 1, column: 0 })
    expect(originalPosition(map, 1, 17)).toEqual({ source: 'main.js', line: 1, column: 2 })
    expect(originalPosition(map, 1, 18)).toEqual({ source: 'main.js', line: 1, column: 18 })
    expect(originalPosition(map, 2, 0)).toBeUndefined()
  })

  test('a bundle line names its source file through the nearest region marker', () => {
    const bundle = ['var a = 1', '//#region src/surfaces/Crasher.tsx', 'function Crasher(props) {', '\tif (props.throwOnRender === true) throw new Error("x");', '}', '//#endregion', 'var b'].join('\n')
    expect(originalFile(bundle, 4)).toEqual({ file: 'src/surfaces/Crasher.tsx', regionLine: 2, offset: 2 })
    expect(originalFile(bundle, 1)).toBeUndefined()
    expect(originalFile(bundle, 7)).toBeUndefined()
  })
})

describe("the bundler's own map", () => {
  test('is read when it is a source map whose Hermes function offsets are those of the bytecode', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'nuib-bundler-map-'))
    try {
      const map = { version: 3, file: 'main.hbc', sources: ['src/App.tsx'], sourcesContent: ['export {}'], mappings: 'AAAA', x_hermes_function_offsets: { 0: [0] } }
      await writeFile(join(directory, 'main.hbc.map'), JSON.stringify(map))
      expect(await readBundlerMap(join(directory, 'main.hbc.map'), { 0: [0] })).toEqual(map)
      // Another compilation: the offsets differ, so the map does not describe this bytecode.
      expect(await readBundlerMap(join(directory, 'main.hbc.map'), { 0: [0, 12] })).toBeUndefined()
      expect(await readBundlerMap(join(directory, 'main.hbc.map'), undefined)).toBeUndefined()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  test('is ignored when the build kept none, or the file is not a usable map', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'nuib-bundler-map-'))
    try {
      expect(await readBundlerMap(undefined, {})).toBeUndefined()
      expect(await readBundlerMap(join(directory, 'missing.map'), {})).toBeUndefined()
      await writeFile(join(directory, 'broken.map'), '{')
      expect(await readBundlerMap(join(directory, 'broken.map'), {})).toBeUndefined()
      await writeFile(join(directory, 'empty.map'), JSON.stringify({ version: 3, sources: [], mappings: '' }))
      expect(await readBundlerMap(join(directory, 'empty.map'), {})).toBeUndefined()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
