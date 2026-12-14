import { registerSurface } from 'nitro-ui-brownfield'
import { Counter, type CounterProps } from './surfaces/Counter'
import { Note, type NoteProps } from './surfaces/Note'
import { Profile, type ProfileProps } from './surfaces/Profile'

// Each props type is the surface's contract: `nuib package` generates the native factories from it
// (`Profile.viewController(userName:)`, `Counter.view(count:)` and `Note.view(title:)` on iOS,
// `Profile.fragment(userName)`, `Counter.view(context, count)` and `Note.view(context, title)` on Android).
registerSurface<ProfileProps>('Profile', Profile)
registerSurface<CounterProps>('Counter', Counter)
registerSurface<NoteProps>('Note', Note)
