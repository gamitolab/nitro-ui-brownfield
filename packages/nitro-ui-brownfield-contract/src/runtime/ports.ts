/**
 * Everything the JS runtime needs from outside itself, as small interfaces. Nothing here is imported from the
 * renderer, the base or nitro-core; the base and the generated code satisfy these shapes, and tests
 * satisfy them with fakes. The only place a value of `RuntimePorts` enters the runtime is `bindRuntime` in
 * `binding.ts`.
 *
 * Not app-facing: the package root does not export this file (app code never names a surface).
 */

/** How a member of a contract is called; one entry per member of a generated token. */
export type MemberDescriptor = { kind: 'sync' | 'promise' | 'void' } | { kind: 'value'; get: string; listen: string }

/**
 * The handle native returns for a line provided from JS (a hybrid object with these methods). The
 * generated `Registration` hybrid object satisfies it.
 */
export interface Registration {
  setEnabled(enabled: boolean): void
  withdraw(): void
}

/**
 * The generated token of a contract (the TypeScript half): `Shape` is the contract interface, `Hybrid`
 * the host-provided hybrid object `consume` returns, `Functions` the struct of functions JS hands to `provide`,
 * keyed by member name (value members by their `get` and `listen` names). For a member that crosses in a generated struct the token's own
 * `provide` turns these functions into the wire struct, so the runtime always passes the contract's own parameter
 * list.
 *
 * Both statics carry the bundle-side hash; native compares it with the binary's and fails with the marked
 * `contract-mismatch` message.
 */
export interface ContractToken<Shape, Hybrid, Functions> {
  readonly name: string
  readonly hash: string
  readonly members: { readonly [K in keyof Shape]: MemberDescriptor }
  /** Whether the binary has this contract's `consume` and `provide` statics (generated guard). */
  known(): boolean
  consume(hash: string): Hybrid
  provide(hash: string, functions: Functions, scope: string | undefined, enabled: boolean): Registration
}

/** Returned by a value listener registration on the wire (`ValueSubscription` of the spec). */
export interface WireSubscription {
  remove(): void
}

/**
 * Surface identity (base `useSurface().id`). A React hook: called during render, in the same
 * order on every render. `undefined` when the component is not inside a surface (not reachable in brownfield, where
 * the base wraps every root; such a component provides at module scope and is not gated).
 */
export interface SurfaceIdentityPort {
  useSurfaceId(): string | undefined
}

/** Surface activity reaching React. */
export interface SurfaceActivityPort {
  /** True when the surface is active, or when native has not reported it yet. */
  isSurfaceActive(surfaceId: string): boolean
  /** Calls `listener` after each change of that surface's activity. Returns a function that stops it. */
  subscribeSurfaceActivity(surfaceId: string, listener: (isActive: boolean) => void): () => void
}

/** The base's "flush this surface", verbatim. */
export interface SurfaceFlush {
  /** Runs `fn`; React updates it schedules in that surface's root are committed before it returns. Falls back to a plain call while that root is rendering or after it is gone. */
  flushSurface<T>(surfaceId: string, fn: () => T): T
}

/**
 * The runtime lifecycle as far as JavaScript can see it. Only "will destroy"
 * matters to JS: native drops every React line itself; JS stops calling native and stops pushing values. A
 * development reload is a destroy; a hot update re-runs modules in the same runtime and needs no signal.
 */
export interface RuntimeLifecyclePort {
  /** `listener` runs once when the runtime is about to be destroyed, while JavaScript is still alive. */
  subscribeRuntimeWillDestroy(listener: () => void): () => void
}

/** What `bindRuntime` takes. `lifecycle` is optional: without it, JS relies on native dropping the lines. */
export interface RuntimePorts {
  readonly identity: SurfaceIdentityPort
  readonly activity: SurfaceActivityPort
  readonly flush: SurfaceFlush
  readonly lifecycle?: RuntimeLifecyclePort
}
