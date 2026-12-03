import { describe, expect, test } from 'bun:test'
import { hasDebugInfo, parseBuildId, parseCodeSize, parseMachOUuid } from '../../src/publish/symbols'

describe('symbol identifiers', () => {
  test('the Mach-O UUID of the arm64 slice from dwarfdump --uuid', () => {
    const output = 'UUID: 826A491D-0656-37F9-9F4A-266784294360 (arm64) /x/HostUI\nUUID: 11111111-2222-3333-4444-555555555555 (x86_64) /x/HostUI\n'
    expect(parseMachOUuid(output)).toBe('826A491D-0656-37F9-9F4A-266784294360')
    expect(parseMachOUuid(output, 'x86_64')).toBe('11111111-2222-3333-4444-555555555555')
    expect(() => parseMachOUuid('nothing')).toThrow(/No arm64 UUID/)
  })

  test('the GNU build id from llvm-readelf -n', () => {
    const output = 'Displaying notes found in: .note.gnu.build-id\n  Owner Data size Description\n  GNU 0x00000014 NT_GNU_BUILD_ID (unique build ID bitstring)\n    Build ID: 3f1c0a9be2d4\n'
    expect(parseBuildId(output)).toBe('3f1c0a9be2d4')
    expect(() => parseBuildId('no notes')).toThrow(/No GNU build id/)
  })

  test('debug info is a .debug_info section in llvm-readelf -S', () => {
    expect(hasDebugInfo('  [27] .debug_info PROGBITS 0000 1234\n')).toBe(true)
    expect(hasDebugInfo('  [12] .text PROGBITS 0000 1234\n  [13] .gnu_debuglink PROGBITS\n')).toBe(false)
  })

  test('code size sums the first two figures of each row, Mach-O and ELF, without header or totals', () => {
    const macho = '__TEXT\t__DATA\t__OBJC\tothers\tdec\thex\n2967556\t28364\t0\t15826471\t18822391\t11f34f7\t/a.o\n19068\t4360\t0\t51483\t74911\t1249f\t/b.o\n0 0 0 0 0 (TOTALS)\n'
    expect(parseCodeSize(macho)).toBe(2967556 + 28364 + 19068 + 4360)
    const elf = '   text    data     bss     dec     hex filename\n 120000    3000      16  123016   1e088 a.c.o\n'
    expect(parseCodeSize(elf)).toBe(123000)
  })
})
