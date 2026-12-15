import { useEffect, useMemo, useState, useSyncExternalStore, type ReactElement } from 'react'
import { TapGestureRecognizer, Text, View } from 'nitro-ui-renderer'

// How many of these are mounted in the JavaScript runtime, across every open surface. A native screen cannot see
// a surface that is mounted with no host showing it; this count can.
let mounted = 0
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
function changeMounted(by: number): void {
  mounted += by
  for (const listener of [...listeners]) listener()
}

/**
 * State that lives in React only: a tap count, which a native screen never holds, and the number of mounted copies
 * of this component. The example apps use them to show what survives when a host is re-created.
 */
export function Taps(): ReactElement {
  const [taps, setTaps] = useState(0)
  const count = useSyncExternalStore(subscribe, () => mounted)
  useEffect(() => {
    changeMounted(1)
    return () => changeMounted(-1)
  }, [])
  const tap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => setTaps((value) => value + 1)
    return [gesture]
  }, [])
  return (
    <View layout={{ flexDirection: 'row', alignItems: 'center' }}>
      <View gestureRecognizers={tap} layout={{ paddingVertical: 6, paddingHorizontal: 12 }} style={{ background: '#1f2937', cornerRadius: 8 }}>
        <Text fontSize={13} color="#ffffff">Tap</Text>
      </View>
      <Text fontSize={11} color="#555555" layout={{ marginLeft: 8 }}>{`React taps: ${taps}`}</Text>
      <Text fontSize={11} color="#555555" layout={{ marginLeft: 8 }}>{`Mounted blocks: ${count}`}</Text>
    </View>
  )
}
