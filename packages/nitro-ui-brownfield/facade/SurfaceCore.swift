internal import Foundation
internal import QuartzCore
public import UIKit

/// What both hosts share: the descriptor, the surface state machine and the engine's surface controller.
@MainActor final class SurfaceCore {
  private(set) var descriptor: SurfaceDescriptor
  private(set) var state: SurfaceState = .described
  let runtime: BrownfieldRuntime
  weak var owner: (any SurfaceHost)?
  weak var delegate: (any SurfaceHostDelegate)?
  var fallbackView: UIView? {
    didSet {
      oldValue?.removeFromSuperview()
      if case .failed = state { showFallback() }
    }
  }

  private weak var container: UIView?
  private weak var parent: UIViewController?
  /// The renderer controller the engine made for the current mount.
  private var controller: (any EngineSurfaceController)?
  /// The mount request was sent to JavaScript for the current controller.
  private var mountSent = false
  /// Waiting for the container to get a size before mounting (stage 4 needs a sized view).
  private var mountPending = false
  private var mountStart: CFTimeInterval = 0
  private var bootTimings: [StageTiming] = []
  private var timingsReported = false
  private var activityTracker = SurfaceActivityTracker()
  /// What `BrownfieldRuntime.activity(ofSurface:)` returns while this session holds its id.
  var activity: SurfaceActivity { activityTracker.activity }

  init(descriptor: SurfaceDescriptor, runtime: BrownfieldRuntime) {
    self.descriptor = descriptor
    self.runtime = runtime
  }

  func attach(container: UIView) {
    self.container = container
    // Nitro UI hears of a light or dark switch only through its own window class (AppearanceForwarding).
    AppearanceForwarding.observe(container)
  }

  /// Moves the renderer controller under a new parent view controller (nil detaches it).
  func setParent(_ parent: UIViewController?) {
    guard parent !== self.parent else { return }
    if let child = controller?.viewController, child.parent != nil {
      child.willMove(toParent: nil)
      child.removeFromParent()
    }
    self.parent = parent
    if let parent, let child = controller?.viewController {
      parent.addChild(child)
      child.didMove(toParent: parent)
    }
  }

  /// Called by the hosts: true from `viewDidAppear`, false from `viewWillDisappear` or when the block leaves its window.
  /// Being covered is not a transition: `state` does not change. `coveredByPresentation`: the host
  /// disappears under a full-screen presentation, so its order is kept for its next activation.
  func setAppeared(_ appeared: Bool, coveredByPresentation: Bool = false) {
    guard activityTracker.setActive(appeared, coveredByPresentation: coveredByPresentation, nextOrder: runtime.nextActivationOrder) else { return }
    runtime.surfaceActivityDidChange(self)
    sendActivityToJavaScript()
  }

  /// Tells JavaScript this surface's activity while its root exists.
  private func sendActivityToJavaScript() {
    guard mountSent, runtime.hasHandlers, runtime.holds(self) else { return }
    runtime.engine.sendSurfaceActivity(surfaceId: descriptor.id, isActive: activity.isActive)
  }

  // MARK: Transitions

  // App commands (open, retry, close, updateProps) go through `Commands`: issued from one of the library's own
  // callbacks, they run on the next main run-loop turn instead of inside the transition.

  /// described → mounting. Called by the host when it is placed (`viewDidLoad`, `didMoveToWindow`).
  func open() {
    Commands.run { [self] in openNow() }
  }

  /// The transition described → mounting itself, also used by the runtime to remount after a restart.
  func openNow() {
    guard state == .described else { return }
    guard runtime.register(self) else { return failAsDuplicate() }
    begin()
  }

  /// Retry: failed → mounting. Boot causes discard the failed runtime so a new one is created.
  func retry() {
    Commands.run { [self] in
      guard case .failed(let failure) = state else { return }
      hideFallback()
      // A host that failed as a duplicate may open once the other host released the id.
      guard runtime.register(self) else { return failAsDuplicate() }
      if failure.cause.isBootCause { runtime.discardFailedRuntime() }
      begin()
    }
  }

  /// Close: any state → closed. Idempotent. A deferred close keeps this session alive until it runs, also when the
  /// host that owned it was released.
  func close() {
    Commands.run { [self] in closeNow() }
  }

  private func closeNow() {
    guard state != .closed else { return }
    unmountJavaScriptRoot()
    removeController()
    hideFallback()
    mountPending = false
    runtime.unregister(self)
    setState(.closed)
  }

  /// Validates the props at once (and throws if they are invalid), then stores them and sends them to
  /// JavaScript once the root exists. A failed surface keeps them for its next mount, as on Android; nothing is
  /// sent until then. Issued from a callback, storing and sending happen on the next turn.
  func updateProps(_ props: SurfaceProps) throws {
    switch state {
    case .described, .mounting, .live, .failed: break
    case .closed, .suspended: return
    }
    let json = try SurfaceDescriptor.encodeProps(props)
    Commands.run { [self] in apply(props, json: json) }
  }

  private func apply(_ props: SurfaceProps, json: String) {
    switch state {
    case .described, .mounting, .live, .failed: break
    case .closed, .suspended: return
    }
    descriptor.props = props
    guard mountSent, runtime.hasHandlers else { return }
    do {
      try runtime.engine.update(surfaceId: descriptor.id, propsJson: json)
    } catch {
      BrownfieldLog.log("[brownfield] update of %@ threw: %@", descriptor.id, String(describing: error))
    }
  }

  /// Runtime restart, first half: the runtime is about to be replaced. Drops the root and goes back to described.
  func detachForRuntimeReplacement() {
    unmountJavaScriptRoot()
    removeController()
    mountPending = false
    setState(.described)
  }

  /// The container was laid out; mounts if a mount was waiting for a size.
  func containerDidLayout() {
    if let container { AppearanceForwarding.observe(windowOf: container) }
    guard mountPending, let container, !container.bounds.isEmpty else { return }
    mountPending = false
    Commands.transition { mount() }
  }

  // MARK: Reports from JavaScript

  func jsReportedReady() {
    guard state == .mounting else { return }
    let ms = BrownfieldRuntime.ms(since: mountStart)
    BrownfieldLog.log("[brownfield] stage=mount ms=%.3f surface=%@", ms, descriptor.id)
    setState(.live)
    reportTimings(mount: .ran(durationMs: ms))
  }

  func jsReportedFailure(cause: SurfaceFailureReason, message: String) {
    guard state == .mounting || state == .live else { return }
    let mount: StageOutcome? = state == .mounting ? .failed(durationMs: BrownfieldRuntime.ms(since: mountStart)) : nil
    // JavaScript already unmounted the root of a failed surface.
    mountSent = false
    fail(SurfaceFailure(cause: cause, message: message, stage: nil), mount: mount)
  }

  // MARK: Private

  private func begin() {
    mountSent = false
    timingsReported = false
    setState(.mounting)
    switch runtime.ensureReady(for: self) {
    case .waiting:
      // Stays in mounting; runtimeDidFinishBoot continues once the runtime is configured and booted.
      return
    case .failed(let timings, let failure):
      bootTimings = timings
      fail(failure, mount: .notReached)
    case .ready(let timings):
      bootTimings = timings
      mountWhenSized()
    }
  }

  /// The boot this surface waited for ended.
  func runtimeDidFinishBoot(timings: [StageTiming], failure: SurfaceFailure?) {
    guard state == .mounting, !mountSent else { return }
    bootTimings = timings
    if let failure {
      fail(failure, mount: .notReached)
    } else {
      mountWhenSized()
    }
  }

  private func mountWhenSized() {
    guard state == .mounting else { return }
    if let container, !container.bounds.isEmpty {
      mount()
    } else {
      mountPending = true
    }
  }

  /// Stage 4: creates the renderer controller, embeds its view, and asks JavaScript to render into it.
  private func mount() {
    guard state == .mounting else { return }
    guard runtime.hasHandlers else {
      fail(
        SurfaceFailure(
          cause: .surfaceNotRegistered, message: "nitro-ui-brownfield was not evaluated by the app bundle",
          stage: nil),
        mount: .notReached)
      return
    }
    let controller: any EngineSurfaceController
    do {
      controller = try runtime.engine.makeSurfaceController()
    } catch {
      fail(SurfaceFailure(cause: .renderException, message: String(describing: error), stage: nil), mount: .notReached)
      return
    }
    self.controller = controller
    embed(controller.viewController)
    mountStart = CACurrentMediaTime()
    mountSent = true
    do {
      // The first commit, and so reportReady or reportFailed, may arrive during this call or later.
      try runtime.engine.mount(
        surfaceId: descriptor.id, name: descriptor.name, propsJson: descriptor.propsJson, in: controller)
      // Seed JavaScript's mirror with the value at mount; later changes follow from setAppeared.
      sendActivityToJavaScript()
      BrownfieldLog.log(
        "[brownfield] mount call returned ms=%.3f surface=%@ live=%@", BrownfieldRuntime.ms(since: mountStart),
        descriptor.id, state == .live ? "yes" : "no")
    } catch {
      guard state == .mounting else { return }
      unmountJavaScriptRoot()
      fail(
        SurfaceFailure(cause: .renderException, message: String(describing: error), stage: nil),
        mount: .failed(durationMs: BrownfieldRuntime.ms(since: mountStart)))
    }
  }

  /// Another host holds this descriptor id. This host fails; the holder is not touched.
  private func failAsDuplicate() {
    mountSent = false
    timingsReported = false
    bootTimings = BrownfieldRuntime.notReached
    setState(.mounting)
    fail(
      SurfaceFailure(
        cause: .duplicateSurfaceId(id: descriptor.id), message: "Surface id \(descriptor.id) is already open in another host",
        stage: nil),
      mount: .notReached)
  }

  private func fail(_ failure: SurfaceFailure, mount: StageOutcome?) {
    BrownfieldLog.log("[brownfield] surface %@ (%@) failed: %@", descriptor.id, descriptor.name, failure.description)
    mountPending = false
    removeController()
    setState(.failed(failure))
    showFallback()
    if let mount { reportTimings(mount: mount) }
  }

  private func reportTimings(mount: StageOutcome) {
    guard !timingsReported, let owner else { return }
    timingsReported = true
    let timings = SurfaceTimings(
      surfaceId: descriptor.id, boot: bootTimings, mount: StageTiming(stage: .mount, outcome: mount))
    delegate?.surfaceHost(owner, didReport: timings)
  }

  private func setState(_ newState: SurfaceState) {
    guard newState != state else { return }
    state = newState
    guard let delegate else { return }
    // A host released without close() closes from its deinit, when the weak owner is already nil: the delegate
    // still hears `closed`, through a stand-in carrying the same descriptor and state.
    delegate.surfaceHost(owner ?? ReleasedSurfaceHost(core: self), didChange: newState)
  }

  private func unmountJavaScriptRoot() {
    guard mountSent else { return }
    mountSent = false
    guard runtime.hasHandlers else { return }
    do {
      try runtime.engine.unmount(surfaceId: descriptor.id)
    } catch {
      BrownfieldLog.log("[brownfield] unmount of %@ threw: %@", descriptor.id, String(describing: error))
    }
  }

  private func embed(_ child: UIViewController) {
    guard let container else { return }
    if let parent {
      parent.addChild(child)
    }
    // Size the root view before mounting: a synchronous first render lays out against this frame.
    child.view.frame = container.bounds
    child.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    container.addSubview(child.view)
    if let parent { child.didMove(toParent: parent) }
  }

  private func removeController() {
    guard let child = controller?.viewController else { return }
    if child.parent != nil { child.willMove(toParent: nil) }
    child.view.removeFromSuperview()
    if child.parent != nil { child.removeFromParent() }
    controller = nil
  }

  private func showFallback() {
    guard let fallbackView, let container else { return }
    fallbackView.frame = container.bounds
    fallbackView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    container.addSubview(fallbackView)
  }

  private func hideFallback() {
    fallbackView?.removeFromSuperview()
  }
}

/// Stands in for a host that was released without `close()`, so its delegate can be told `closed`.
/// It forwards to the session the host owned; every command on it is a no-op once closed.
@MainActor final class ReleasedSurfaceHost: SurfaceHost {
  private let core: SurfaceCore

  init(core: SurfaceCore) { self.core = core }

  var descriptor: SurfaceDescriptor { core.descriptor }
  var state: SurfaceState { core.state }
  var delegate: (any SurfaceHostDelegate)? {
    get { core.delegate }
    set { core.delegate = newValue }
  }
  var fallbackView: UIView? {
    get { core.fallbackView }
    set { core.fallbackView = newValue }
  }
  func updateProps(_ props: SurfaceProps) throws { try core.updateProps(props) }
  func retry() { core.retry() }
  func close() { core.close() }
}
