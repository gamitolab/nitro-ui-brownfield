import type { ComponentType, ReactNode } from 'react'

/**
 * App scope: wraps every surface root in the same provider tree.
 * Specified but not built in this version.
 * @throws Error always.
 */
export function setAppScope(_Scope: ComponentType<{ children: ReactNode }>): void {
  throw new Error('setAppScope is not built in this version')
}
