import type { ReactElement } from 'react'
import { Text } from 'nitro-ui-renderer'

/** One line of state on a screen; PASS lines are green, FAIL lines red. */
export function Line(props: { text: string }): ReactElement {
  const color = props.text.includes(' FAIL') ? '#b91c1c' : props.text.includes(' PASS') ? '#047857' : '#111827'
  return <Text fontSize={13} color={color}>{props.text}</Text>
}
