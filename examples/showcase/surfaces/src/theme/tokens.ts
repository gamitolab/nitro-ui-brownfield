import { useColorScheme } from 'nitro-ui-renderer'

/**
 * The Nuib colour tokens, light and dark, from the documentation site's theme
 * (website/src/styles/theme.css). The host apps carry the same values as native colours.
 */
const light = {
  ink: '#161a22',
  paper: '#ffffff',
  page: '#f6f7f9',
  muted: '#5a6375',
  line: '#8a93a6',
  hairline: '#dfe3ea',
  react: '#b06a00',
  reactFill: '#fbefd9',
  reactDeep: '#8a5300',
  risk: '#c23b32',
  riskFill: '#fbe6e4',
  riskDeep: '#962b24',
}

export type Palette = typeof light

const dark: Palette = {
  ink: '#e9edf5',
  paper: '#1a1f29',
  page: '#12161d',
  muted: '#a3acbd',
  line: '#6b7487',
  hairline: '#2c3340',
  react: '#e2a23e',
  reactFill: '#33250e',
  reactDeep: '#f0c27a',
  risk: '#f07a70',
  riskFill: '#3b1a17',
  riskDeep: '#f5a9a2',
}

/**
 * The appearance a host passes to a surface. On iOS an open surface does not follow a light/dark switch
 * (`useColorScheme()` keeps the value it had at mount, on iOS), so the host apps pass the appearance as
 * a prop and update it with `updateProps` when their trait collection changes.
 */
export type ColorScheme = 'light' | 'dark'

/** The palette for the appearance the host passed, or the system appearance when it passed none. */
export function usePalette(colorScheme?: ColorScheme): Palette {
  const system = useColorScheme()
  return (colorScheme ?? system) === 'dark' ? dark : light
}
