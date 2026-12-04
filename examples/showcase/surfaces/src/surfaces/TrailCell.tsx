import type { ReactElement } from 'react'
import { Image, Text, View } from 'nitro-ui-renderer'
import { compactSubtitle, subtitle, trailImage, useDecodedTrailImages, type Trail, type Units } from '../data/trails'
import type { Palette } from '../theme/tokens'

export type CellKind = 'image' | 'text'
/** `full` for a full-width list; `compact` for the half-width columns of side by side. */
export type CellSize = 'full' | 'compact'

/**
 * The trail cell of the Nitro UI list. Its metrics match the native cell exactly: that equality is the point of the
 * comparison. Both sizes keep the 72 pt row.
 * - full: 48 pt tile with an 8 pt radius, 16/22 semibold name, 13/18 muted subtitle, difficulty tag at the end.
 * - compact: 40 pt tile, 8 pt padding and gap, 14/18 semibold name, 12/16 muted subtitle without the region, the
 *   difficulty tag under the subtitle.
 */
export function TrailCell(props: {
  trail: Trail
  cell: CellKind
  units: Units
  palette: Palette
  size?: CellSize
}): ReactElement {
  useDecodedTrailImages()
  const { trail, palette } = props
  const compact = props.size === 'compact'
  const tile = compact ? 40 : 48
  const tag = (
    <View layout={{ paddingHorizontal: 8, paddingVertical: 2 }} style={{ cornerRadius: 999, background: palette.page }}>
      <Text fontSize={12} color={palette.muted}>{trail.difficulty}</Text>
    </View>
  )
  return (
    <View
      layout={{ height: 72, flexDirection: 'row', alignItems: 'center', gap: compact ? 8 : 12, paddingHorizontal: compact ? 8 : 16 }}
      style={{ background: palette.paper }}
    >
      {props.cell === 'image' ? (
        <Image
          image={trailImage(trail)}
          decodeSize="view"
          recyclingKey={trail.image}
          layout={{ width: tile, height: tile }}
          style={{ cornerRadius: 8 }}
        />
      ) : (
        <View
          layout={{ width: tile, height: tile, alignItems: 'center', justifyContent: 'center' }}
          style={{ cornerRadius: 8, background: palette.hairline }}
        >
          <Text fontSize={17} fontWeight="semibold" color={palette.ink}>{trail.name.slice(0, 1)}</Text>
        </View>
      )}
      {compact ? (
        <View layout={{ flex: 1, flexDirection: 'column', alignItems: 'flex-start' }}>
          <Text fontSize={14} fontWeight="semibold" color={palette.ink} numberOfLines={1} ellipsizeMode="tail">{trail.name}</Text>
          <Text fontSize={12} color={palette.muted} numberOfLines={1} ellipsizeMode="tail">{compactSubtitle(trail, props.units)}</Text>
          {tag}
        </View>
      ) : (
        <View layout={{ flex: 1, flexDirection: 'column' }}>
          <Text fontSize={16} fontWeight="semibold" color={palette.ink} numberOfLines={1}>{trail.name}</Text>
          <Text fontSize={13} color={palette.muted} numberOfLines={1}>{subtitle(trail, props.units)}</Text>
        </View>
      )}
      {compact ? null : tag}
    </View>
  )
}
