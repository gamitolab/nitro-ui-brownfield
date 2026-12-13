/**
 * A minimal, self-contained React root for tests. Real `react-reconciler` 0.34.0, the version `nitro-ui-renderer`
 * uses, with a host config that keeps plain objects. Like `renderRoot` in the renderer, each root gets its own
 * reconciler instance.
 *
 * `flushSync` on the handle is this file's own copy of the member `flushSurface` expects on the renderer's
 * `RootHandle` (`src/renderRoot.ts` of `nitro-ui-renderer`), so the mechanism is tested whether or not the installed
 * renderer has the member. Keep the two bodies in step.
 */
import type { ReactNode } from 'react'
// @ts-expect-error: `react-reconciler` ships no declarations and this package does not install its types; the
// reconciler checks the host config at run time.
import Reconciler from 'react-reconciler'

type Instance = { type: string; props: Record<string, unknown>; children: (Instance | TextInstance)[] }
type TextInstance = { text: string }
type Container = { children: (Instance | TextInstance)[] }

const DefaultEventPriority = 32

function createHostConfig() {
  let currentUpdatePriority = 0
  return {
    supportsMutation: true,
    supportsPersistence: false,
    supportsMicrotasks: true,
    supportsHydration: false,
    isPrimaryRenderer: true,
    createInstance: (type: string, props: Record<string, unknown>): Instance => ({ type, props, children: [] }),
    createTextInstance: (text: string): TextInstance => ({ text }),
    shouldSetTextContent: () => false,
    resetTextContent: () => {},
    commitTextUpdate: (t: TextInstance, _old: string, text: string) => {
      t.text = text
    },
    appendInitialChild: (p: Instance, c: Instance | TextInstance) => void p.children.push(c),
    appendChild: (p: Instance, c: Instance | TextInstance) => void p.children.push(c),
    appendChildToContainer: (p: Container, c: Instance | TextInstance) => void p.children.push(c),
    insertBefore: (p: Instance, c: Instance | TextInstance, b: Instance | TextInstance) => void p.children.splice(p.children.indexOf(b), 0, c),
    insertInContainerBefore: (p: Container, c: Instance | TextInstance, b: Instance | TextInstance) => void p.children.splice(p.children.indexOf(b), 0, c),
    removeChild: (p: Instance, c: Instance | TextInstance) => void p.children.splice(p.children.indexOf(c), 1),
    removeChildFromContainer: (p: Container, c: Instance | TextInstance) => void p.children.splice(p.children.indexOf(c), 1),
    detachDeletedInstance: () => {},
    clearContainer: (c: Container) => {
      c.children.length = 0
    },
    finalizeInitialChildren: () => false,
    getRootHostContext: () => ({}),
    getChildHostContext: (parent: object) => parent,
    getPublicInstance: (i: Instance) => i,
    prepareForCommit: () => null,
    resetAfterCommit: () => {},
    commitUpdate: (i: Instance, _type: string, _old: unknown, props: Record<string, unknown>) => {
      i.props = props
    },
    hideInstance: () => {},
    unhideInstance: () => {},
    hideTextInstance: () => {},
    unhideTextInstance: () => {},
    preparePortalMount: () => {},
    scheduleTimeout: setTimeout,
    cancelTimeout: clearTimeout,
    noTimeout: -1,
    setCurrentUpdatePriority: (p: number) => {
      currentUpdatePriority = p
    },
    getCurrentUpdatePriority: () => currentUpdatePriority,
    resolveUpdatePriority: () => currentUpdatePriority || DefaultEventPriority,
    scheduleMicrotask: (fn: () => void) => queueMicrotask(fn),
    shouldAttemptEagerTransition: () => false,
    trackSchedulerEvent: () => {},
    resolveEventTimeStamp: () => performance.now(),
    resolveEventType: () => null,
    requestPostPaintCallback: () => {},
    maySuspendCommit: () => false,
    preloadInstance: () => false,
    startSuspendingCommit: () => {},
    suspendInstance: () => {},
    suspendOnActiveViewTransition: () => {},
    waitForCommitToBeReady: () => null,
    getInstanceFromNode: () => null,
    beforeActiveInstanceBlur: () => {},
    afterActiveInstanceBlur: () => {},
    prepareScopeUpdate: () => {},
    getInstanceFromScope: () => null,
    resetFormInstance: () => {},
    NotPendingTransition: null,
    HostTransitionContext: { $$typeof: Symbol.for('react.context'), Provider: null, Consumer: null, _currentValue: null, _currentValue2: null, _threadCount: 0 },
  }
}

export interface TestRootHandle {
  /** Renders `node` and commits before returning. */
  render(node: ReactNode): void
  /** Unmounts and commits before returning. Calling it again does nothing. */
  unmount(): void
  /** Same contract as `flushSync` on the renderer's `RootHandle`. */
  flushSync<T>(fn: () => T): T
  /** The text of the committed tree. */
  text(): string
}

export function createTestRootHandle(): TestRootHandle {
  // biome-ignore lint: the host config is checked by the reconciler at run time, not by its declared type.
  const NitroUIRenderer = Reconciler(createHostConfig() as any)
  const container: Container = { children: [] }
  const root = NitroUIRenderer.createContainer(container, 1, null, false, null, 'test-', () => {}, () => {}, () => {}, () => {}, null)
  const textOf = (n: Instance | TextInstance): string => ('text' in n ? n.text : n.children.map(textOf).join(''))
  let isUnmounted = false
  return {
    render(node) {
      if (isUnmounted) return
      NitroUIRenderer.updateContainerSync(node, root, null, null)
      NitroUIRenderer.flushSyncWork()
    },
    unmount() {
      if (isUnmounted) return
      isUnmounted = true
      NitroUIRenderer.updateContainerSync(null, root, null, null)
      NitroUIRenderer.flushSyncWork()
    },
    // --- the body of RootHandle.flushSync, as the renderer's renderRoot.ts has it once its root handle can flush ---
    flushSync(fn) {
      if (isUnmounted || NitroUIRenderer.isAlreadyRendering()) {
        return fn();
      }
      // Like react-dom's flushSync(fn): updates that fn schedules in this root are committed before this returns.
      return NitroUIRenderer.flushSyncFromReconciler(fn);
    },
    // --- end ---
    text: () => container.children.map(textOf).join(''),
  }
}

/** Lets React commit updates scheduled from outside a render (microtasks and the scheduler's timers). */
export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}
