import type { ReactElement } from 'react'
import { Text, TextInput, View, useColorScheme, useKeyboardInset } from 'nitro-ui-renderer'
import { Taps } from './Taps'

export interface NoteProps {
  /** The heading the native screen gives the block. */
  title: string
}

/**
 * A block with a text field, for a native screen that shows the keyboard over it and changes its frame. It shows
 * the keyboard inset and the color scheme it reads, and its last line stays at the bottom of the block, whatever the
 * block's height.
 */
export function Note(props: NoteProps): ReactElement {
  const keyboardInset = useKeyboardInset()
  const colorScheme = useColorScheme()
  return (
    <View layout={{ flex: 1, padding: 12, justifyContent: 'space-between' }} style={{ background: '#fef3c7', cornerRadius: 12 }}>
      <Text fontSize={13} color="#92400e">{props.title}</Text>
      <TextInput placeholder="Write a note" layout={{ height: 40, paddingHorizontal: 10, borderWidth: 1 }} style={{ background: '#ffffff', cornerRadius: 8, borderColor: '#d6d3d1' }} />
      <Text fontSize={13}>{`Keyboard inset: ${Math.round(keyboardInset)}`}</Text>
      <Text fontSize={13}>{`Color scheme: ${colorScheme}`}</Text>
      <Taps />
      <Text fontSize={11} color="#555555">Block bottom</Text>
    </View>
  )
}
