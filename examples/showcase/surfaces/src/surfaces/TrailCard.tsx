import { useCallback, type ReactElement } from 'react'
import { Image, Text, View } from 'nitro-ui-renderer'
import { toggleSaved, useSaved } from '../data/savedStore'
import { formatAscent, formatDistance, trailById, trailImage, useDecodedTrailImages, type Units } from '../data/trails'
import { Button } from '../theme/Button'
import { usePalette, type ColorScheme } from '../theme/tokens'

export interface TrailCardProps {
  trailId: number
  units: Units
  /** Throws while rendering, to show the failure path (`renderException`) and the native fallback. */
  fail?: boolean
  /** Shows a Save button bound to the store `TrailSaved` reads (the two-surfaces case). */
  showSave?: boolean
  /** The host's appearance; see `usePalette`. */
  colorScheme?: ColorScheme
}

/** The embedded block: one trail as a card inside a native screen. Native code changes its props while it is on screen. */
export function TrailCard(props: TrailCardProps): ReactElement {
  useDecodedTrailImages()
  if (props.fail === true) throw new Error('TrailCard was asked to fail')
  const palette = usePalette(props.colorScheme)
  const saved = useSaved()
  const toggle = useCallback(() => toggleSaved(props.trailId), [props.trailId])
  const trail = trailById(props.trailId)
  if (trail === undefined) {
    return (
      <View layout={{ flex: 1, padding: 16, justifyContent: 'center' }} style={{ background: palette.paper }}>
        <Text fontSize={15} color={palette.muted}>{`No trail with id ${props.trailId}`}</Text>
      </View>
    )
  }
  return (
    <View layout={{ flex: 1, flexDirection: 'column', gap: 8, padding: 16 }} style={{ background: palette.paper }}>
      <View layout={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        <Image image={trailImage(trail)} decodeSize="view" layout={{ width: 72, height: 72 }} style={{ cornerRadius: 8 }} />
        <View layout={{ flex: 1, flexDirection: 'column', gap: 4 }}>
          <Text fontSize={17} fontWeight="semibold" color={palette.ink} numberOfLines={2}>{trail.name}</Text>
          <Text fontSize={13} color={palette.muted}>{trail.region}</Text>
          <Text fontSize={15} color={palette.ink}>
            {`${formatDistance(trail, props.units)} · ${formatAscent(trail, props.units)} · ${trail.difficulty}`}
          </Text>
        </View>
      </View>
      {props.showSave === true ? (
        <View layout={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text fontSize={12} color={palette.muted}>{`{ trailId: ${props.trailId}, units: "${props.units}" }`}</Text>
          <Button title={saved.has(trail.id) ? 'Saved' : 'Save'} onPress={toggle} palette={palette} />
        </View>
      ) : null}
    </View>
  )
}
