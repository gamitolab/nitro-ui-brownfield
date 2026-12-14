import { useMemo, useState, type ReactElement } from 'react'
import { Linking } from 'nitro-links'
import { TapGestureRecognizer, Text, View } from 'nitro-ui-renderer'

/** The URL the surfaces open. Each example app declares itself the handler of this scheme, so no browser is needed. */
export const EXAMPLE_LINK = 'nuib-example://link'

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** A control that opens {@link EXAMPLE_LINK} with `Linking.openURL` and shows how the call ended. */
export function OpenLink(): ReactElement {
  const [status, setStatus] = useState('not opened')
  const tap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      try {
        Linking.openURL(EXAMPLE_LINK).then(
          () => setStatus('opened'),
          (error: unknown) => setStatus(`failed: ${reason(error)}`),
        )
      } catch (error) {
        setStatus(`failed: ${reason(error)}`)
      }
    }
    return [gesture]
  }, [])
  return (
    <View layout={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}>
      <View gestureRecognizers={tap} layout={{ paddingVertical: 6, paddingHorizontal: 12 }} style={{ background: '#1f2937', cornerRadius: 8 }}>
        <Text fontSize={13} color="#ffffff">Open link</Text>
      </View>
      <Text fontSize={11} color="#555555" layout={{ marginLeft: 8 }}>{`Link: ${status}`}</Text>
    </View>
  )
}
