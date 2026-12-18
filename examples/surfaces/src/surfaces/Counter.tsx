import type { ReactElement } from 'react'
import { useContract, useProvide, useValue } from 'nitro-ui-brownfield-contract'
import { Text, View } from 'nitro-ui-renderer'
import { AppServices, CounterReport } from '../contracts/generated/app.contract.generated'
import { OpenLink } from './OpenLink'

export interface CounterProps {
  /** The native screen's count; it changes the props of the open block. */
  count: number
}

/**
 * A block embedded in a native screen; the native screen changes its props. It shows the native app's `messages`
 * value and answers the native screen's `CounterReport.describe()` with what it renders.
 */
export function Counter(props: CounterProps): ReactElement {
  const messages = useValue(useContract(AppServices).messages)
  useProvide(CounterReport, {
    describe: () => `React count: ${props.count}`,
    describeLater: async () => `React count: ${props.count}`,
  })
  return (
    <View layout={{ flex: 1, padding: 16, justifyContent: 'center' }} style={{ background: '#ecfdf5', cornerRadius: 12 }}>
      <Text fontSize={13} color="#065f46">React block</Text>
      <Text fontSize={28} fontWeight="bold">{`Native count: ${props.count}`}</Text>
      <Text fontSize={13}>{`Messages: ${messages ?? 'none'}`}</Text>
      <OpenLink />
    </View>
  )
}
