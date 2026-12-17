import { Component, type ReactElement, type ReactNode } from 'react'
import { Text, View } from 'nitro-ui-renderer'
import { describeError, report } from '../journal'

/**
 * Shows why a screen could not render instead of a blank area: a `ContractError` thrown by a hook of the library
 * (for example `runtime-gone` while the runtime restarts) shows here.
 */
export class Fallback extends Component<{ name: string; children: ReactNode }, { error?: string }> {
  override state: { error?: string } = {}

  static getDerivedStateFromError(error: unknown) {
    return { error: describeError(error) }
  }

  override componentDidCatch(error: unknown) {
    report(`render FAIL ${this.props.name}: ${describeError(error)}`)
  }

  override render(): ReactNode {
    if (this.state.error === undefined) return this.props.children
    return <Failure name={this.props.name} error={this.state.error} />
  }
}

function Failure(props: { name: string; error: string }): ReactElement {
  return (
    <View layout={{ flex: 1, padding: 16 }} style={{ background: '#fef2f2' }}>
      <Text fontSize={16} fontWeight="bold" color="#b91c1c">{`${props.name} could not render`}</Text>
      <Text fontSize={13} color="#7f1d1d">{props.error}</Text>
    </View>
  )
}
