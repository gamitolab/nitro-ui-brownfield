import { useMemo, useState, type ReactElement } from 'react'
import { ContractError, useContract } from 'nitro-ui-brownfield-contract'
import { TapGestureRecognizer, Text, View } from 'nitro-ui-renderer'
import { AppServices } from '../contracts/generated/app.contract.generated'

/** A failure as the surfaces show it: the contract reason when it is a `ContractError`. */
function reason(error: unknown): string {
  if (error instanceof ContractError) return error.reason
  return error instanceof Error ? error.message : String(error)
}

/**
 * The greeting of the native app: a sync call to the host's `AppServices` provider during render. Where nobody
 * provides it (the viewer app), the reason is shown instead.
 */
export function Greeting(props: { name: string }): ReactElement {
  const app = useContract(AppServices)
  const text = useMemo(() => {
    try {
      return app.greeting(props.name)
    } catch (error) {
      return `No greeting: ${reason(error)}`
    }
  }, [app, props.name])
  return <Text fontSize={15}>{text}</Text>
}

/** A "Check in" control: a Promise call to the native app, whose answer it shows. */
export function CheckIn(): ReactElement {
  const app = useContract(AppServices)
  const [status, setStatus] = useState('not checked in')
  const tap = useMemo(() => {
    const gesture = new TapGestureRecognizer()
    gesture.onTap = () => {
      setStatus('waiting')
      app.checkIn().then(setStatus, (error: unknown) => setStatus(`failed: ${reason(error)}`))
    }
    return [gesture]
  }, [app])
  return (
    <View layout={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}>
      <View gestureRecognizers={tap} layout={{ paddingVertical: 6, paddingHorizontal: 12 }} style={{ background: '#3730a3', cornerRadius: 8 }}>
        <Text fontSize={13} color="#ffffff">Check in</Text>
      </View>
      <Text fontSize={11} color="#555555" layout={{ marginLeft: 8 }}>{`Check-in: ${status}`}</Text>
    </View>
  )
}
