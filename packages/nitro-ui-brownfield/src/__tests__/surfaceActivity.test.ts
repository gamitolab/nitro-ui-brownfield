/** Surface activity reaching React: the JavaScript mirror (`../surfaceActivity`). */
import { describe, expect, test } from 'bun:test'
import { createSurfaceActivity } from '../surfaceActivity'

function setup(mounted: string[] = ['a']) {
  const ids = new Set(mounted)
  const warnings: string[] = []
  const activity = createSurfaceActivity({ isMounted: (id) => ids.has(id), warn: (message) => warnings.push(message) })
  return { activity, ids, warnings }
}

describe('surface activity mirror', () => {
  test('unknown surface reads as active', () => {
    const { activity } = setup([])
    expect(activity.isSurfaceActive('x')).toBe(true)
  })

  test('a mounted surface reads as active until native reports it', () => {
    const { activity } = setup(['a'])
    expect(activity.isSurfaceActive('a')).toBe(true)
  })

  test('reports update the flag and notify in order', () => {
    const { activity } = setup(['a'])
    const seen: boolean[] = []
    activity.subscribeSurfaceActivity('a', (isActive) => seen.push(isActive))
    activity.report('a', false)
    expect(activity.isSurfaceActive('a')).toBe(false)
    activity.report('a', true)
    expect(activity.isSurfaceActive('a')).toBe(true)
    expect(seen).toEqual([false, true])
  })

  test('a report equal to the current value notifies nobody', () => {
    const { activity } = setup(['a'])
    const seen: boolean[] = []
    activity.subscribeSurfaceActivity('a', (isActive) => seen.push(isActive))
    activity.report('a', true) // unknown reads as active: no change
    activity.report('a', false)
    activity.report('a', false)
    expect(seen).toEqual([false])
  })

  test('listeners of other surfaces are not called', () => {
    const { activity } = setup(['a', 'b'])
    const seen: string[] = []
    activity.subscribeSurfaceActivity('a', () => seen.push('a'))
    activity.subscribeSurfaceActivity('b', () => seen.push('b'))
    activity.report('b', false)
    expect(seen).toEqual(['b'])
    expect(activity.isSurfaceActive('a')).toBe(true)
  })

  test('unsubscribe stops notifications; calling it twice is harmless', () => {
    const { activity } = setup(['a'])
    const seen: boolean[] = []
    const stop = activity.subscribeSurfaceActivity('a', (isActive) => seen.push(isActive))
    stop()
    stop()
    activity.report('a', false)
    expect(seen).toEqual([])
  })

  test('the same function subscribed twice is two subscriptions', () => {
    const { activity } = setup(['a'])
    const seen: boolean[] = []
    const listener = (isActive: boolean) => seen.push(isActive)
    const stopFirst = activity.subscribeSurfaceActivity('a', listener)
    activity.subscribeSurfaceActivity('a', listener)
    stopFirst()
    activity.report('a', false)
    expect(seen).toEqual([false])
  })

  test('a report for a surface that is not mounted is ignored', () => {
    const { activity, ids } = setup([])
    activity.report('a', false)
    expect(activity.isSurfaceActive('a')).toBe(true)
    ids.add('a')
    expect(activity.isSurfaceActive('a')).toBe(true)
  })

  test('forget (unmount or failure) makes the surface unknown again and drops its listeners without calling them', () => {
    const { activity } = setup(['a'])
    const seen: boolean[] = []
    activity.subscribeSurfaceActivity('a', (isActive) => seen.push(isActive))
    activity.report('a', false)
    activity.forget('a')
    expect(activity.isSurfaceActive('a')).toBe(true)
    activity.report('a', true)
    activity.report('a', false)
    // Only the report before `forget` reached the listener.
    expect(seen).toEqual([false])
  })

  test('a covered surface that mounts again with the same id is covered as soon as native sends its activity', () => {
    // Native sends the activity right after every mount, so no stale entry is needed.
    const { activity, ids } = setup(['a'])
    activity.report('a', false)
    ids.delete('a')
    activity.forget('a') // unmount on retry or restart
    ids.add('a') // mounted again
    expect(activity.isSurfaceActive('a')).toBe(true) // the one-report window, documented
    activity.report('a', false) // the report native sends right after the mount
    expect(activity.isSurfaceActive('a')).toBe(false)
  })

  test('a stale report queued before an unmount and delivered after a remount is corrected by the mount report', () => {
    const { activity, ids } = setup(['a'])
    ids.delete('a')
    activity.forget('a')
    ids.add('a')
    activity.report('a', true) // stale, from before the unmount
    activity.report('a', false) // sent after the new mount, delivered later in the same order
    expect(activity.isSurfaceActive('a')).toBe(false)
  })

  test('a throwing listener is reported and does not stop the others', () => {
    const { activity, warnings } = setup(['a'])
    const seen: string[] = []
    activity.subscribeSurfaceActivity('a', () => {
      throw new Error('boom')
    })
    activity.subscribeSurfaceActivity('a', () => seen.push('second'))
    activity.report('a', false)
    expect(seen).toEqual(['second'])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('boom')
  })

  test('a listener that unsubscribes another during delivery does not break the loop', () => {
    const { activity } = setup(['a'])
    const seen: string[] = []
    let stopSecond = () => {}
    activity.subscribeSurfaceActivity('a', () => {
      seen.push('first')
      stopSecond()
    })
    stopSecond = activity.subscribeSurfaceActivity('a', () => seen.push('second'))
    activity.report('a', false)
    activity.report('a', true)
    expect(seen).toEqual(['first', 'second', 'first'])
  })
})
