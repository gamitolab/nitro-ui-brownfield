import type { ReactElement } from 'react'
import { Text, View } from 'nitro-ui-renderer'
import { OpenLink } from './OpenLink'

export interface CounterProps {
  /** The native screen's count; it changes the props of the open block. */
  count: number
}

/** A block embedded in a native screen; the native screen changes its props. */
export function Counter(props: CounterProps): ReactElement {
  return (
    <View layout={{ flex: 1, padding: 16, justifyContent: 'center' }} style={{ background: '#ecfdf5', cornerRadius: 12 }}>
      <Text fontSize={13} color="#065f46">React block</Text>
      <Text fontSize={28} fontWeight="bold">{`Native count: ${props.count}`}</Text>
      <OpenLink />
    </View>
  )
}
