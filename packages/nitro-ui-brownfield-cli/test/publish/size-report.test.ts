import { describe, expect, test } from 'bun:test'
import { CONTRACT_SCHEMA } from '../../src/contract'
import { type Manifest, MANIFEST_SCHEMA } from '../../src/manifest'
import { formatSizeReport, sizeReport } from '../../src/publish/size-report'

const MB = 1024 * 1024
function manifest(version: string, binary: number, bytecode = 15000): Manifest {
  return {
    schema: MANIFEST_SCHEMA,
    artifact: { name: 'ShopReact', version, variant: 'release' },
    nitroUIVersion: '0.3.0',
    hashes: { contract: 'c' },
    contract: { schema: CONTRACT_SCHEMA, surfaces: [], channels: [] },
    nativeModules: [],
    toolchain: {},
    platforms: {
      ios: {
        minimum: '16.0',
        module: 'ShopReact',
        swiftPackage: 'ios/ShopReact',
        slices: {
          'ios-arm64': { binary, binaryUnstripped: binary + 5 * MB, frameworkObject: 20 * MB, frameworkCode: 3 * MB, facadeCode: 150000, bytecode, interface: 15000 },
        },
      },
      android: {
        minSdk: 26,
        repository: 'android/maven',
        coordinate: 'dev.example:shop-react:' + version,
        package: 'dev.example.shopreact',
        aar: 6 * MB,
        facadeClasses: 20000,
        abis: { 'arm64-v8a': { runtimeLibrary: 12 * MB, frameworkObject: 40 * MB, frameworkCode: 3 * MB, bytecode, libraries: 5 * MB } },
      },
    },
  }
}

describe('size report', () => {
  test('without a previous version: weight per layer and slice/ABI as packaged, no difference', () => {
    const report = sizeReport(manifest('1.0.0', 10 * MB))
    expect(report.previous).toBeNull()
    expect(report.units).toEqual([
      { platform: 'ios', unit: 'ios-arm64', sizes: { engine: 10 * MB - 3 * MB - 150000, framework: 3 * MB, facade: 150000 + 15000, content: 15000, total: 10 * MB + 15000 + 15000 }, previous: null, delta: null },
      { platform: 'android', unit: 'arm64-v8a', sizes: { engine: 12 * MB - 3 * MB + 5 * MB, framework: 3 * MB, facade: 20000, content: 15000, total: 17 * MB + 15000 + 20000 }, previous: null, delta: null },
    ])
    expect(report.aar).toEqual({ size: 6 * MB, previous: null, delta: null })
    expect(report.notes).toContain('no previous published version: sizes only, no difference')
  })

  test('with a previous version: the difference per layer and in total', () => {
    const report = sizeReport(manifest('1.1.0', 10 * MB + 2048, 16000), manifest('1.0.0', 10 * MB))
    const ios = report.units[0]!
    expect(report.previous).toEqual({ version: '1.0.0' })
    expect(ios.delta).toEqual({ engine: 2048, framework: 0, facade: 0, content: 1000, total: 3048 })
    expect(report.units[1]!.delta).toEqual({ engine: 0, framework: 0, facade: 0, content: 1000, total: 1000 })
    const text = formatSizeReport(report)
    expect(text).toContain('Size report: ShopReact 1.1.0, as packaged (stripped), against 1.0.0')
    expect(text).toMatch(/ios\s+ios-arm64\s+6\.86 MB\s+3\.00 MB\s+161\.1 KB\s+15\.6 KB\s+10\.03 MB/)
    expect(text).toMatch(/Δ\s+\+2\.0 KB\s+0\s+0\s+\+1000 B\s+\+3\.0 KB/)
    expect(text).toContain('android AAR file: 6.00 MB (0)')
  })
})
