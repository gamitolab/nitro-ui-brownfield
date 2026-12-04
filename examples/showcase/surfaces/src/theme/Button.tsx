import { useMemo, type ReactElement } from 'react'
import { TapGestureRecognizer, Text, View } from 'nitro-ui-renderer'
import type { Palette } from './tokens'

/** A small secondary button drawn by React: amber outline, amber text. */
export function Button(props: {
  title: string
  onPress: () => void
  palette: Palette
  wide?: boolean
}): ReactElement {
  const { onPress } = props
  const tap = useMemo(() => {
    const recognizer = new TapGestureRecognizer()
    recognizer.onTap = () => onPress()
    return recognizer
  }, [onPress])
  return (
    <View
      gestureRecognizers={[tap]}
      layout={{
        height: 36,
        paddingHorizontal: 14,
        alignItems: 'center',
        justifyContent: 'center',
        alignSelf: props.wide === true ? 'stretch' : 'auto',
        borderWidth: 1.5,
      }}
      style={{ cornerRadius: 10, borderColor: props.palette.react, background: props.palette.paper }}
    >
      <Text fontSize={15} fontWeight="semibold" color={props.palette.reactDeep}>{props.title}</Text>
    </View>
  )
}
