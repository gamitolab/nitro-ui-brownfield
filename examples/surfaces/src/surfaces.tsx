import { registerSurface } from 'nitro-ui-brownfield'
import { Counter, type CounterProps } from './surfaces/Counter'
import { Profile, type ProfileProps } from './surfaces/Profile'

// Each props type is the surface's contract: `nuib package` generates the native factories from it
// (`Profile.viewController(userName:)` and `Counter.view(count:)` on iOS, `Profile.fragment(userName)` and
// `Counter.view(context, count)` on Android).
registerSurface<ProfileProps>('Profile', Profile)
registerSurface<CounterProps>('Counter', Counter)
