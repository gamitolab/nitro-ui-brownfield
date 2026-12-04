import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Keyboard, Text, TextInput, View, useKeyboardInset, type TextInputRef } from 'nitro-ui-renderer'
import { trailById } from '../data/trails'
import { usePalette, type ColorScheme, type Palette } from '../theme/tokens'

export interface TrailNotesProps {
  trailId: number
  /**
   * The host's Save button. Native code cannot read the field, so it asks React to save: each new value saves the
   * current text, clears the field and hides the keyboard.
   */
  saveRequest?: number
  /**
   * Shows the keyboard inset read with `useKeyboardInset`. The iOS host passes false: in an embedded surface on iOS the
   * hook is suspected of stretching the host's layout.
   */
  showKeyboardInset?: boolean
  /** The host's appearance; see `usePalette`. */
  colorScheme?: ColorScheme
}

interface Note {
  text: string
  when: string
}

/** The inset line, in its own component so `useKeyboardInset` is only called when the host asks for it. */
function KeyboardInsetLine({ palette }: { palette: Palette }): ReactElement {
  const keyboardInset = useKeyboardInset()
  return (
    <View layout={{ flexDirection: 'row', gap: 8 }}>
      <Text fontSize={12} color={palette.ink}>{`keyboard inset ${Math.round(keyboardInset)}`}</Text>
      <Text fontSize={12} color={palette.muted}>from useKeyboardInset</Text>
    </View>
  )
}

/** The keyboard case: a React text field with the system keyboard, under a native Save bar. */
export function TrailNotes(props: TrailNotesProps): ReactElement {
  const palette = usePalette(props.colorScheme)
  const trail = trailById(props.trailId)
  const field = useRef<TextInputRef>(null)
  const text = useRef('')
  const handled = useRef(props.saveRequest ?? 0)
  const [notes, setNotes] = useState<Note[]>([
    { text: 'Carry a map, the cairns vanish in cloud', when: 'yesterday' },
    { text: 'Parking fills by 8, arrive early', when: 'last week' },
  ])

  useEffect(() => {
    const request = props.saveRequest ?? 0
    if (request === handled.current) return
    handled.current = request
    const value = text.current.trim()
    if (value.length > 0) {
      setNotes((previous) => [{ text: value, when: 'just now' }, ...previous])
      field.current?.setText('')
      text.current = ''
    }
    void Keyboard.dismiss()
  }, [props.saveRequest])

  return (
    <View layout={{ flex: 1, flexDirection: 'column', gap: 8, padding: 16 }} style={{ background: palette.paper }}>
      <Text fontSize={13} color={palette.muted}>Note for this trail</Text>
      <TextInput
        ref={field}
        placeholder="Write a note"
        onTextChanged={(change) => {
          text.current = change.text
        }}
        layout={{ height: 44, paddingHorizontal: 12, borderWidth: 1 }}
        style={{ background: palette.page, cornerRadius: 10, borderColor: palette.hairline }}
      />
      {props.showKeyboardInset === true ? <KeyboardInsetLine palette={palette} /> : null}
      {notes.map((note, index) => (
        <View key={`${index}-${note.text}`} layout={{ flexDirection: 'column', paddingVertical: 6 }}>
          <Text fontSize={15} color={palette.ink} numberOfLines={1} ellipsizeMode="tail">{note.text}</Text>
          <Text fontSize={12} color={palette.muted}>{`${trail?.name ?? 'This trail'} · ${note.when}`}</Text>
        </View>
      ))}
    </View>
  )
}
