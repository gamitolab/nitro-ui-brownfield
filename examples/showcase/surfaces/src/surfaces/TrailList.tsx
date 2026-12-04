import { useMemo, type ReactElement } from 'react'
import { createListDataSource, List, Text, View } from 'nitro-ui-renderer'
import { trails, type Trail, type Units } from '../data/trails'
import { usePalette, type ColorScheme } from '../theme/tokens'
import { TrailCell, type CellKind, type CellSize } from './TrailCell'

export interface TrailListProps {
  /** Rows in the list (0, 100, 1,000 or 10,000 in the stress controls); rows repeat the ten trails in order. */
  items: number
  cell: CellKind
  /** `compact` in the half-width columns of side by side; `full` (the default) elsewhere. */
  size?: CellSize
  units?: Units
  /** Shows only trails up to this distance, in km. With a filter the list shows the data set once and a header. */
  maxKm?: number
  easyOnly?: boolean
  /** The host's appearance; see `usePalette`. */
  colorScheme?: ColorScheme
}

type Rows = { trail: Trail }

/** The Nitro UI list of the comparison: Nitro UI `List`, the same cell metrics as the native list, photos decoded once. */
export function TrailList(props: TrailListProps): ReactElement {
  const palette = usePalette(props.colorScheme)
  const units = props.units ?? 'km'
  const filtered = props.maxKm !== undefined || props.easyOnly !== undefined
  const rows = useMemo(() => {
    if (filtered) {
      return trails.filter(
        (trail) =>
          (props.maxKm === undefined || trail.distanceKm <= props.maxKm) &&
          (props.easyOnly !== true || trail.difficulty === 'Easy'),
      )
    }
    const count = Math.max(0, Math.floor(props.items))
    return Array.from({ length: count }, (_, index) => trails[index % trails.length]!)
  }, [filtered, props.items, props.maxKm, props.easyOnly])
  const source = useMemo(() => {
    const data = createListDataSource<Rows>()
    data.replaceData(rows.map((trail, index) => ({ key: String(index), type: 'trail' as const, data: trail, height: 72 })))
    return data
  }, [rows])
  // Empty: with Items 0 both columns show the same message; the native column draws its own copy.
  if (!filtered && rows.length === 0) {
    return (
      <View layout={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 }} style={{ background: palette.paper }}>
        <Text fontSize={13} color={palette.muted}>No trails. Set Items above 0.</Text>
      </View>
    )
  }
  const list = (
    <List<Rows>
      dataSource={source}
      estimatedItemSize={72}
      layout={{ flex: 1 }}
      renderers={{ trail: ({ item }) => <TrailCell trail={item.data} cell={props.cell} size={props.size} units={units} palette={palette} /> }}
    />
  )
  if (!filtered) return list
  return (
    <View layout={{ flex: 1, flexDirection: 'column' }} style={{ background: palette.paper }}>
      <View layout={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 8 }}>
        <Text fontSize={13} fontWeight="semibold" color={palette.ink}>{`${rows.length} of ${trails.length} trails`}</Text>
        <Text fontSize={13} color={palette.muted}>scrolls inside the surface</Text>
      </View>
      {list}
    </View>
  )
}
