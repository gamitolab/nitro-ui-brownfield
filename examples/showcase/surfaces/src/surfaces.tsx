import { registerSurface } from 'nitro-ui-brownfield'
import { TrailCard, type TrailCardProps } from './surfaces/TrailCard'
import { TrailDetail, type TrailDetailProps } from './surfaces/TrailDetail'
import { TrailList, type TrailListProps } from './surfaces/TrailList'
import { TrailNotes, type TrailNotesProps } from './surfaces/TrailNotes'
import { TrailPlanner, type TrailPlannerProps } from './surfaces/TrailPlanner'
import { TrailSaved, type TrailSavedProps } from './surfaces/TrailSaved'

// Each props type is the surface's contract: `nuib package` generates the native factories from it
// (for example `TrailCard.view(trailId:units:fail:)` on iOS and `TrailCard.view(context, trailId, units, fail)` on Android).
registerSurface<TrailListProps>('TrailList', TrailList)
registerSurface<TrailCardProps>('TrailCard', TrailCard)
registerSurface<TrailDetailProps>('TrailDetail', TrailDetail)
registerSurface<TrailNotesProps>('TrailNotes', TrailNotes)
registerSurface<TrailPlannerProps>('TrailPlanner', TrailPlanner)
registerSurface<TrailSavedProps>('TrailSaved', TrailSaved)
