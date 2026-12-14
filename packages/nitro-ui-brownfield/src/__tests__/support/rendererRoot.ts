/**
 * The real `renderRoot` of the `nitro-ui-renderer` this package resolves (the installed, patched copy), for tests.
 *
 * `renderRoot` and the modules it imports need native Nitro objects, so the globals they read are stubbed while a test
 * file uses it and restored afterwards:
 * - `NitroModulesProxy`: `nitro-core` refuses to load without it, and the renderer's host config imports
 *   `nitro-ui-core`, whose generated modules load `nitro-core`. The stub reports the version `nitro-core` expects.
 * - `nitroLayout`: read when a root is created.
 * - `__DEV__`.
 *
 * Every other member of a stub is inert: it returns the stub itself. Components in these tests render no host view,
 * so no native view is created.
 */
import { afterAll, beforeAll } from 'bun:test'
import { dirname, join } from 'node:path'
import type { ReactElement } from 'react'

/** The members of the renderer's `RootHandle` these tests use. */
export interface RendererRootHandle {
  render(element: ReactElement, options?: { sync?: boolean }): void
  unmount(): void
  flushSync<T>(fn: () => T): T
}

export type RendererRenderRoot = (element: ReactElement, controller: never, options?: { syncFirstRender?: boolean }) => RendererRootHandle

export interface RendererHarness {
  /** The renderer's `renderRoot`. Available from `beforeAll` on. */
  renderRoot: RendererRenderRoot
  /** A stand-in for the native view controller a root renders into. */
  controller(): never
}

const STUBBED = ['NitroModulesProxy', 'nitroLayout', '__DEV__'] as const

/** Lets React commit updates scheduled from outside a render (microtasks and the scheduler's timers). */
export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * Registers the `beforeAll` and `afterAll` of the calling test file that stub the globals, load `renderRoot` and
 * restore the globals. Call it at the top level of the file.
 */
export function useRendererRoot(): RendererHarness {
  const saved = new Map<string, PropertyDescriptor | undefined>()
  // biome-ignore lint: an inert stand-in for native objects; every member returns itself.
  let inert: any
  let renderRoot: RendererRenderRoot | undefined

  beforeAll(async () => {
    for (const key of STUBBED) saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    inert = new Proxy(function () {}, { get: (_t, key) => (key === Symbol.toPrimitive ? () => 0 : inert), apply: () => inert })
    const coreDir = dirname(Bun.resolveSync('nitro-core/package.json', import.meta.dir))
    const coreVersion = ((await Bun.file(join(coreDir, 'package.json')).json()) as { version: string }).version
    const nitroModules = new Proxy(function () {}, { get: (_t, key) => (key === 'version' ? coreVersion : inert) })
    Object.assign(globalThis, { NitroModulesProxy: nitroModules, nitroLayout: inert, __DEV__: false })
    // The renderer's package exports do not expose `renderRoot.ts` alone, and its root import loads native modules.
    const rendererDir = dirname(Bun.resolveSync('nitro-ui-renderer/package.json', import.meta.dir))
    renderRoot = (await import(join(rendererDir, 'src/renderRoot.ts'))).renderRoot as RendererRenderRoot
  })

  afterAll(async () => {
    // The renderer schedules layout in later tasks; let them run against the stubs before restoring the globals.
    await settle()
    for (const key of STUBBED) {
      const descriptor = saved.get(key)
      if (descriptor === undefined) delete (globalThis as Record<string, unknown>)[key]
      else Object.defineProperty(globalThis, key, descriptor)
    }
  })

  return {
    renderRoot: (element, controller, options) => {
      if (renderRoot === undefined) throw new Error('useRendererRoot(): renderRoot is available from beforeAll on')
      return renderRoot(element, controller, options)
    },
    controller: () => ({ view: inert, addOnSizeChangedListener: () => ({ remove() {} }) }) as never,
  }
}
