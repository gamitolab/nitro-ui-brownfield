import type { ReactElement } from 'react'
import { Text, View } from 'nitro-ui-renderer'
import { useSaved } from '../data/savedStore'
import { usePalette, type ColorScheme } from '../theme/tokens'

export interface TrailSavedProps {
  /** The host's appearance; see `usePalette`. */
  colorScheme?: ColorScheme
}

/** The second surface of the two-surfaces case: the count of saved trails, read from the store `TrailCard` writes. */
export function TrailSaved(props: TrailSavedProps): ReactElement {
  const palette = usePalette(props.colorScheme)
  const count = useSaved().size
  return (
    <View layout={{ flex: 1, flexDirection: 'column', gap: 2, padding: 16, justifyContent: 'center' }} style={{ background: palette.paper }}>
      <Text fontSize={13} color={palette.muted}>Saved trails</Text>
      <View layout={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6 }}>
        <Text fontSize={34} fontWeight="semibold" color={palette.ink}>{String(count)}</Text>
        <Text fontSize={15} color={palette.muted} layout={{ marginBottom: 6 }}>{count === 1 ? 'trail' : 'trails'}</Text>
      </View>
      <Text fontSize={12} color={palette.muted}>read from the shared store</Text>
    </View>
  )
}
