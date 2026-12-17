// Single source for the versions the documentation states.
// Change the Nitro UI version here and every page that imports it follows.

/** The one Nitro UI version the published release of Nitro UI Brownfield supports. Every install command prints it. */
export const NITRO_UI_VERSION = '0.3.0';

/**
 * The Nitro UI version the library on the main branch supports, which the next release publishes. While it differs
 * from NITRO_UI_VERSION the install page says so; the release step sets NITRO_UI_VERSION to it.
 */
export const NEXT_NITRO_UI_VERSION = '0.6.1';

/** Toolchain requirements, as declared by Nitro UI and by this library's build files. */
export const TOOLCHAIN = {
  xcode: '27',
  iosMinimum: '16',
  androidMinSdk: '26',
  androidCompileSdk: '36',
  ndk: '29.0.14206865',
  cmake: '3.22.1',
  jdk: '17',
  swiftTools: '6.4',
} as const;

/** The example projects in the public repository: two native apps and the React project they share. */
export const EXAMPLE_APPS = {
  ios: 'examples/ios',
  android: 'examples/android',
  surfaces: 'examples/surfaces',
  contractIos: 'examples/contract-ios',
  contractAndroid: 'examples/contract-android',
} as const;

/**
 * True when the supported Nitro UI version is the given one or newer. Pages use it to word upstream status
 * ("included in 0.3.0") so the text stays true when the supported version changes.
 */
export function supportedIsAtLeast(version: string): boolean {
  const parse = (v: string) => v.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const [a, b] = [parse(NITRO_UI_VERSION), parse(version)];
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return true;
}
