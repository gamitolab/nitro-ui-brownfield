import type { ReactElement } from 'react'
import { useSurface } from 'nitro-ui-brownfield'
import { Text, View } from 'nitro-ui-renderer'
import { CheckIn, Greeting } from './AppServices'
import { OpenLink } from './OpenLink'

export interface ProfileProps {
  userName: string
}

/** A full-screen surface the native app pushes on its own navigation stack. */
export function Profile(props: ProfileProps): ReactElement {
  const surface = useSurface()
  return (
    <View layout={{ flex: 1, padding: 24, justifyContent: 'center', alignItems: 'center' }} style={{ background: '#eef2ff' }}>
      <Text fontSize={26} fontWeight="bold">{`Profile of ${props.userName}`}</Text>
      <Text fontSize={15}>React full-screen surface</Text>
      <Greeting name={props.userName} />
      <Text fontSize={11} color="#555555">{`${surface.name} ${surface.id}`}</Text>
      <OpenLink />
      <CheckIn />
    </View>
  )
}
