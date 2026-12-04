import { useMemo, useState, type ReactElement } from 'react'
import { createStackNavigator, NavigationContainer, useNavigation, type StackNavigationProp } from 'nitro-ui-navigation'
import { TapGestureRecognizer, Text, View } from 'nitro-ui-renderer'
import { formatDistance, trailById, trails } from '../data/trails'
import { Button } from '../theme/Button'
import { usePalette, type ColorScheme, type Palette } from '../theme/tokens'
import { TrailCell } from './TrailCell'

export interface TrailPlannerProps {
  /** The trail selected when the planner opens. */
  trailId: number
  /** The host's appearance; see `usePalette`. */
  colorScheme?: ColorScheme
}

type Routes = {
  PickTrail: undefined
  PickDay: { trailId: number }
}

const Stack = createStackNavigator<Routes>()
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function Tap(props: { onTap: () => void; children: ReactElement }): ReactElement {
  const { onTap } = props
  const tap = useMemo(() => {
    const recognizer = new TapGestureRecognizer()
    recognizer.onTap = () => onTap()
    return recognizer
  }, [onTap])
  return <View gestureRecognizers={[tap]}>{props.children}</View>
}

function Steps(props: { current: 1 | 2; palette: Palette }): ReactElement {
  const chip = (step: 1 | 2) => (
    <View
      layout={{ paddingHorizontal: 10, paddingVertical: 4, borderWidth: 1 }}
      style={{
        cornerRadius: 999,
        background: props.current === step ? props.palette.reactFill : props.palette.paper,
        borderColor: props.palette.react,
      }}
    >
      <Text fontSize={13} color={props.palette.reactDeep}>{`Step ${step}`}</Text>
    </View>
  )
  return (
    <View layout={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
      {chip(1)}
      <Text fontSize={13} color={props.palette.muted}>›</Text>
      {chip(2)}
    </View>
  )
}

/** The back case: two steps on a navigation stack inside one surface. */
export function TrailPlanner(props: TrailPlannerProps): ReactElement {
  const palette = usePalette(props.colorScheme)
  const [selected, setSelected] = useState(props.trailId)

  function PickTrail(): ReactElement {
    const navigation = useNavigation<StackNavigationProp<Routes>>()
    return (
      <View layout={{ flex: 1, flexDirection: 'column', gap: 12, padding: 16 }} style={{ background: palette.page }}>
        <Steps current={1} palette={palette} />
        <Text fontSize={22} fontWeight="semibold" color={palette.ink}>Pick a trail</Text>
        {trails.slice(0, 3).map((trail) => (
          <Tap key={trail.id} onTap={() => setSelected(trail.id)}>
            <View layout={{ borderWidth: 2 }} style={{ cornerRadius: 10, borderColor: trail.id === selected ? palette.react : palette.page }}>
              <TrailCell trail={trail} cell="image" units="km" palette={palette} />
            </View>
          </Tap>
        ))}
        <Button title="Next" onPress={() => navigation.push('PickDay', { trailId: selected })} palette={palette} wide />
      </View>
    )
  }

  function PickDay({ route }: { route: { params: Routes['PickDay'] } }): ReactElement {
    const [day, setDay] = useState('Sat')
    const trail = trailById(route.params.trailId)
    return (
      <View layout={{ flex: 1, flexDirection: 'column', gap: 12, padding: 16 }} style={{ background: palette.page }}>
        <Steps current={2} palette={palette} />
        <Text fontSize={22} fontWeight="semibold" color={palette.ink}>Pick a day</Text>
        <Text fontSize={15} color={palette.muted}>{trail ? `${trail.name} · ${formatDistance(trail, 'km')}` : ''}</Text>
        <View layout={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {days.map((name) => (
            <Tap key={name} onTap={() => setDay(name)}>
              <View
                layout={{ paddingHorizontal: 12, paddingVertical: 6, borderWidth: 1 }}
                style={{ cornerRadius: 999, borderColor: palette.react, background: name === day ? palette.reactFill : palette.paper }}
              >
                <Text fontSize={15} color={palette.reactDeep}>{name}</Text>
              </View>
            </Tap>
          ))}
        </View>
      </View>
    )
  }

  // Each step is a screen of the stack. The native bar of the inner stack is hidden: the host's bar names the screen.
  return (
    <NavigationContainer>
      <Stack.Navigator initialRouteName="PickTrail" screenOptions={{ headerShown: false }}>
        <Stack.Screen name="PickTrail" component={PickTrail} />
        <Stack.Screen name="PickDay" component={PickDay} />
      </Stack.Navigator>
    </NavigationContainer>
  )
}
