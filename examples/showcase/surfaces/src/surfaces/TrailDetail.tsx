import type { ReactElement } from 'react'
import { Image, ScrollView, ScrollViewContent, Text, View } from 'nitro-ui-renderer'
import { formatAscent, formatDistance, trailById, trailImage, useDecodedTrailImages, type Trail } from '../data/trails'
import { Button } from '../theme/Button'
import { usePalette, type ColorScheme, type Palette } from '../theme/tokens'
import { TrailCell } from './TrailCell'

export interface TrailDetailProps {
  trailId: number
  /** The short form shown in a native sheet. */
  compact?: boolean
  /** The host's appearance; see `usePalette`. */
  colorScheme?: ColorScheme
}

/** Words for the trail of the day; other trails get a line built from their data. */
const about: Record<number, { text: string; short: string; waypoints: string[] }> = {
  1: {
    text: 'A high ridge walk past three tarns on the Northern Fells. Allow a full day and check the forecast.',
    short: 'A high ridge walk past three tarns. Allow a full day.',
    waypoints: ['Dale head car park', 'First tarn', 'Third tarn and the ridge'],
  },
}

function describe(trail: Trail) {
  return about[trail.id] ?? {
    text: `A ${trail.difficulty.toLowerCase()} walk in the ${trail.region}.`,
    short: `A ${trail.difficulty.toLowerCase()} walk in the ${trail.region}.`,
    waypoints: [],
  }
}

function Stat(props: { label: string; value: string; palette: Palette }): ReactElement {
  return (
    <View layout={{ flex: 1, flexDirection: 'column', gap: 2, padding: 12 }} style={{ background: props.palette.paper, cornerRadius: 10 }}>
      <Text fontSize={13} color={props.palette.muted}>{props.label}</Text>
      <Text fontSize={22} fontWeight="semibold" color={props.palette.ink}>{props.value}</Text>
    </View>
  )
}

/** A full-screen surface pushed on the native stack, or its compact form inside a native sheet. */
export function TrailDetail(props: TrailDetailProps): ReactElement {
  useDecodedTrailImages()
  const palette = usePalette(props.colorScheme)
  const trail = trailById(props.trailId)
  if (trail === undefined) {
    return <Text fontSize={15} color={palette.muted} layout={{ padding: 16 }}>{`No trail with id ${props.trailId}`}</Text>
  }
  const words = describe(trail)
  if (props.compact === true) {
    return (
      <View layout={{ flex: 1, flexDirection: 'column', gap: 12 }} style={{ background: palette.page }}>
        <TrailCell trail={trail} cell="image" units="km" palette={palette} />
        <View layout={{ flexDirection: 'column', gap: 12, paddingHorizontal: 16 }}>
          <Text fontSize={15} color={palette.ink}>{words.short}</Text>
          <Button title="Start trail" onPress={() => undefined} palette={palette} wide />
        </View>
      </View>
    )
  }
  return (
    <ScrollView layout={{ flex: 1 }} style={{ background: palette.page }}>
      <ScrollViewContent layout={{ flexDirection: 'column', gap: 16, padding: 16 }}>
        <View layout={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          <Image image={trailImage(trail)} decodeSize="view" layout={{ width: 112, height: 112 }} style={{ cornerRadius: 8 }} />
          <View layout={{ flex: 1, flexDirection: 'column', gap: 4 }}>
            <Text fontSize={22} fontWeight="semibold" color={palette.ink}>{trail.name}</Text>
            <Text fontSize={15} color={palette.muted}>{trail.region}</Text>
            <View layout={{ alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 2 }} style={{ cornerRadius: 999, background: palette.paper }}>
              <Text fontSize={12} color={palette.muted}>{trail.difficulty}</Text>
            </View>
          </View>
        </View>
        <View layout={{ flexDirection: 'row', gap: 12 }}>
          <Stat label="Distance" value={formatDistance(trail, 'km')} palette={palette} />
          <Stat label="Ascent" value={formatAscent(trail, 'km')} palette={palette} />
        </View>
        <Text fontSize={16} color={palette.ink}>{words.text}</Text>
        {words.waypoints.length > 0 ? (
          <View layout={{ flexDirection: 'column', gap: 8 }}>
            <Text fontSize={17} fontWeight="semibold" color={palette.ink}>Waypoints</Text>
            {words.waypoints.map((point, index) => (
              <Text key={point} fontSize={15} color={palette.ink}>{`${index + 1}. ${point}`}</Text>
            ))}
          </View>
        ) : null}
        <Button title="Start trail" onPress={() => undefined} palette={palette} wide />
      </ScrollViewContent>
    </ScrollView>
  )
}
