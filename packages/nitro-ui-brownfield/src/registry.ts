import type { ComponentType } from 'react'

/** Valid surface names: a letter, then up to 63 letters, digits, `_`, `.` or `-`. */
export const SURFACE_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/

export type SurfaceComponent = ComponentType<any>

/** Name → component table of one runtime. */
export interface SurfaceRegistry {
  register(name: string, Component: SurfaceComponent): void
  get(name: string): SurfaceComponent | undefined
}

/** Creates an empty registry. `warn` receives the duplicate-registration warning. */
export function createSurfaceRegistry(options: { warn?: (message: string) => void } = {}): SurfaceRegistry {
  const warn = options.warn ?? ((message: string) => console.warn(message))
  const components = new Map<string, SurfaceComponent>()
  return {
    register(name, Component) {
      if (typeof name !== 'string' || !SURFACE_NAME_PATTERN.test(name)) {
        throw new TypeError(`Invalid surface name ${JSON.stringify(name)}: it must match ${SURFACE_NAME_PATTERN}.`)
      }
      if (components.has(name)) {
        warn(`Surface "${name}" was registered again; the new component replaces the previous one.`)
      }
      components.set(name, Component)
    },
    get(name) {
      return components.get(name)
    },
  }
}

/** A value that fits in JSON, checked member by member (functions, `Date` and class instances do not fit). */
export type JsonCompatible<T> = T extends string | number | boolean | null | undefined
  ? T
  : T extends (...args: never[]) => unknown
    ? never
    : T extends object
      ? { [K in keyof T]: JsonCompatible<T[K]> }
      : never

/**
 * Props a surface may declare: an object whose properties fit in JSON. Checked per property, so an `interface`
 * qualifies as well as a type literal (an index-signature constraint would refuse interfaces). `nuib package`
 * applies the stricter contract rules (no `null`, unions of string literals only) when it reads the props.
 */
export type JsonProps<P> = { [K in keyof P]: JsonCompatible<P[K]> }

/** Type of `registerSurface`; the generic keeps the component's props a JSON object. */
export type RegisterSurface = <P extends JsonProps<P>>(name: string, Component: ComponentType<P>) => void
