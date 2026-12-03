import { describe, expect, test } from 'bun:test'
import { decodeMappings, originalFile, originalPosition } from '../../src/publish/sourcemap'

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
