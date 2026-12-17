import type { ReactElement } from 'react'
import { Text, View } from 'nitro-ui-renderer'

/** Provides nothing: the host's explicit call to it fails with `notProvidedHere` (the explicit form). */
export function PlainScreen(): ReactElement {
  return (
    <View layout={{ flex: 1, padding: 16 }} style={{ background: '#f3f4f6' }}>
      <Text fontSize={20} fontWeight="bold">Plain screen</Text>
      <Text fontSize={13}>This React screen provides no contract.</Text>
    </View>
  )
}
