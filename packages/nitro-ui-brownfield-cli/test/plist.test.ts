import { describe, expect, test } from 'bun:test'
import { PlistError, plistStrings } from '../src/plist'

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <!-- <key>Commented</key><string>out</string> -->
  <key>CFBundleName</key>
  <string>ShopReact</string>
  <key>CFBundleSupportedPlatforms</key>
  <array><string>iPhoneOS</string><dict><key>NitroUIBrownfieldVariant</key><string>nested</string></dict></array>
  <key>UIDeviceFamily</key>
  <array><integer>1</integer></array>
  <key>Signed</key><true/>
  <key>Nested</key>
  <dict><key>NitroUIBrownfieldDevServerURL</key><string>nested</string></dict>
  <key>NitroUIBrownfieldDevServerURL</key>
  <string>http://localhost:8081/?a=1&amp;b=&lt;2&gt;&#233;</string>
  <key>NitroUIBrownfieldVariant</key>
  <string>dev</string>
  <key>Empty</key>
  <string></string>
  <key>SelfClosed</key>
  <string/>
</dict>
</plist>
`

/**
 * `plutil -convert binary1` of an Info.plist with the keys CFBundleName, CFBundleSupportedPlatforms (an array),
 * MinimumOSVersion, NitroUIBrownfieldDevServerURL (a non-ASCII string, stored as UTF-16), NitroUIBrownfieldVariant,
 * UIDeviceFamily (an array of integers) and Empty (an empty string).
 */
const BINARY = Buffer.from(
  'YnBsaXN0MDDXAQIDBAUGBwgJCgsNDg9fEBhOaXRyb1VJQnJvd25maWVsZFZhcmlhbnRcQ0ZCdW5kbGVOYW1lXxAdTml0cm9VSUJyb3duZmllbGREZXZTZXJ2ZXJVUkxeVUlEZXZpY2VGYW1pbHlVRW1wdHlfEBBNaW5pbXVtT1NWZXJzaW9uXxAaQ0ZCdW5kbGVTdXBwb3J0ZWRQbGF0Zm9ybXNTZGV2WVNob3BSZWFjdG8QFwBoAHQAdABwADoALwAvAGwAbwBjAGEAbABoAG8AcwB0ADoAOAAwADgAMQAvAOmhDBABUFQxNi4woRBYaVBob25lT1MIFzI/X250h6SosuPl5+jt7wAAAAAAAAEBAAAAAAAAABEAAAAAAAAAAAAAAAAAAAD4',
  'base64',
)

describe('property list strings, read without a macOS tool', () => {
  test('XML: top-level strings only, entities decoded, an empty string is "", nested and non-string values left out', () => {
    expect(plistStrings(Buffer.from(XML))).toEqual({
      CFBundleName: 'ShopReact',
      NitroUIBrownfieldDevServerURL: 'http://localhost:8081/?a=1&b=<2>é',
      NitroUIBrownfieldVariant: 'dev',
      Empty: '',
      SelfClosed: '',
    })
  })

  test('XML: an empty top-level dict has no strings', () => {
    expect(plistStrings(Buffer.from('<?xml version="1.0"?><plist version="1.0"><dict/></plist>'))).toEqual({})
    expect(plistStrings(Buffer.from('<plist version="1.0"><dict></dict></plist>'))).toEqual({})
  })

  test('binary (bplist00): the same top-level strings, ASCII and UTF-16', () => {
    expect(plistStrings(BINARY)).toEqual({
      CFBundleName: 'ShopReact',
      MinimumOSVersion: '16.0',
      NitroUIBrownfieldDevServerURL: 'http://localhost:8081/é',
      NitroUIBrownfieldVariant: 'dev',
      Empty: '',
    })
  })

  test('what is not a property list, or not a dict at the top, is refused, never read as empty', () => {
    expect(() => plistStrings(Buffer.from('<plist/>'))).toThrow(PlistError)
    expect(() => plistStrings(Buffer.from('hello'))).toThrow('not a property list: no <plist> element')
    expect(() => plistStrings(Buffer.from('<plist><array></array></plist>'))).toThrow('the top level is <array>, not <dict>')
    expect(() => plistStrings(Buffer.from('<plist><dict><key>A</key><string>x'))).toThrow('the property list ends inside the top-level <dict>')
    expect(() => plistStrings(BINARY.subarray(0, 60))).toThrow(PlistError)
    expect(() => plistStrings(Buffer.from('bplist00'))).toThrow('the binary property list is truncated')
  })
})
