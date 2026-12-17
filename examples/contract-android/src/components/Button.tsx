import { useMemo, useRef, type ReactElement } from 'react'
import { TapGestureRecognizer, Text, View } from 'nitro-ui-renderer'

/** A tappable label. Its text is its accessibility label. */
export function Button(props: { title: string; onPress: () => void }): ReactElement {
  const onPress = useRef(props.onPress)
  onPress.current = props.onPress
  const gestures = useMemo(() => {
    const tap = new TapGestureRecognizer()
    tap.onTap = () => onPress.current()
    return [tap]
  }, [])
  return (
    <View
      layout={{ paddingVertical: 8, paddingHorizontal: 14, marginVertical: 4, alignItems: 'center' }}
      style={{ background: '#2563eb', cornerRadius: 8 }}
      gestureRecognizers={gestures}
    >
      <Text fontSize={15} fontWeight="semibold" color="#ffffff">{props.title}</Text>
    </View>
  )
}
