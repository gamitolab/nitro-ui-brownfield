public import Foundation
internal import QuartzCore
internal import UIKit

/// Receives the runtime's state changes and boot reports, synchronously and in order, on the main thread.
///
/// The callbacks run inside the runtime's own transitions. A command issued from them (`restart()` or
/// `configure(bundle:bootPolicy:)` on the runtime; `retry()`, `close()` or `updateProps(_:)` on a host, or placing a
/// host so it opens) is not run inside the transition: it is deferred to the next main run-loop turn, in call order.
@MainActor public protocol BrownfieldRuntimeObserver: AnyObject {
  func runtime(_ runtime: BrownfieldRuntime, didChange state: RuntimeState)
  func runtime(_ runtime: BrownfieldRuntime, didFinishBoot report: BootReport)
}

/// Receives runtime lifecycle and surface activity, synchronously and in order, on the main thread, from inside the
/// runtime's own transitions (the delivery rule of `BrownfieldRuntimeObserver`). Any number of listeners, held weakly.
@MainActor public protocol BrownfieldRuntimeListener: AnyObject {
  /// The runtime of `generation` is about to be destroyed; JavaScript is still alive. Roots of surfaces being
  /// remounted were already unmounted.
  func runtimeWillDestroy(_ runtime: BrownfieldRuntime, generation: UInt64)
  /// A runtime of `generation` evaluated the app bundle (state became `ready`).
  func runtimeDidBecomeReady(_ runtime: BrownfieldRuntime, generation: UInt64)
  /// What `activity(ofSurface: id)` returns changed; nil once no host holds that id.
  func runtime(_ runtime: BrownfieldRuntime, surface id: String, didChange activity: SurfaceActivity?)
}

public extension BrownfieldRuntimeListener {
  func runtimeWillDestroy(_ runtime: BrownfieldRuntime, generation: UInt64) {}
  func runtimeDidBecomeReady(_ runtime: BrownfieldRuntime, generation: UInt64) {}
  func runtime(_ runtime: BrownfieldRuntime, surface id: String, didChange activity: SurfaceActivity?) {}
}

/// What a surface that asked for the runtime does next.
enum RuntimeReadiness {
  /// Stages 1-3 are done: mount.
  case ready([StageTiming])
  /// The boot failed: the surface fails with this cause.
  case failed([StageTiming], SurfaceFailure)
  /// The runtime is not configured yet, or is booting: stay in `mounting`; the runtime calls
  /// `SurfaceCore.runtimeDidFinishBoot` when the boot it waits for ends.
  case waiting
}

/// Owns the one JavaScript runtime of the process and boots it in stages.
/// The runtime itself lives in the engine (the library's unpublished core); this type decides when each stage runs.
@MainActor public final class BrownfieldRuntime {
  public static let shared = BrownfieldRuntime(engine: nil, notificationCenter: .default)

  /// Error message the bundler's generated app chunk throws when the static framework does not match.
  static let fingerprintMessage = "Rebuild the app and its bytecode with the same native framework."

  public weak var observer: BrownfieldRuntimeObserver?
  public private(set) var state: RuntimeState = .notStarted {
    didSet {
      if state != oldValue { observer?.runtime(self, didChange: state) }
    }
  }
  public private(set) var lastBootReport: BootReport?
  /// Increments each time stage 1 creates a JavaScript runtime. 0 before the first boot. Never reset.
  public private(set) var generation: UInt64 = 0
  /// Where the JavaScript of the most recent boot came from; nil before the first boot. The same value as
  /// `lastBootReport?.loadedContent`.
  public var loadedContent: LoadedContent? { lastBootReport?.loadedContent }

  private var bundle: BundleSource?
  /// What `bundle` is, for the report of the boots that use it.
  private var content: LoadedContent = .embedded
  /// A boot is running: it must never be entered again from inside itself.
  private var bootInProgress = false
  private var policy: BootPolicy = .lazy
  /// The engine, obtained once through `nuib_make_engine` the first time a runtime or a surface needs it.
  private(set) lazy var engine: any Engine = {
    let engine = providedEngine ?? EngineEntry.engine
    engine.reports = reports
    return engine
  }()
  private lazy var reports = RuntimeReports(runtime: self)
  /// The app bundle installed its surface handlers in the current runtime.
  var hasHandlers: Bool { engine.hasSurfaceHandlers }
  private var surfaces: [String: WeakSurface] = [:]
  /// Surfaces in `mounting` that wait for a boot: opened before `configure`, or while the runtime was booting.
  private var waiting: [String: WeakSurface] = [:]
  /// Stage 1 created a runtime that has not been destroyed yet.
  private var hasRuntime = false
  private var listeners: [WeakListener] = []

  /// Nil for the process's runtime, which gets the engine from the core; the unit tests pass their own.
  private let providedEngine: (any Engine)?
  private var memoryWarningObserver: (any NSObjectProtocol)?

  /// `shared` is the only instance an app has. The unit tests make their own, with an engine and a notification
  /// center of theirs.
  init(engine: (any Engine)?, notificationCenter: NotificationCenter) {
    providedEngine = engine
    // Closed surfaces are garbage the JavaScript engine has not collected yet: when the system warns about memory,
    // ask for that collection, so a host gets the memory back without wiring anything. UIKit posts the warning on
    // the main thread.
    memoryWarningObserver = notificationCenter.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil
    ) { [weak self] _ in
      guard Thread.isMainThread else { return }
      MainActor.assumeIsolated { self?.systemDidWarnAboutMemory() }
    }
  }

  /// Sets where the app's JavaScript comes from and when the runtime boots.
  /// Hosts may open before this call (for example while the app downloads its scripts): they wait in `mounting`,
  /// and this call boots the runtime at once, whatever the policy, then mounts them or fails them with the boot
  /// failure. With `.eager`, runs stages 1-3 before returning; failures become `state == .failed`, never a crash.
  ///
  /// A later call replaces the configuration. If the runtime has booted (or failed to), it is destroyed and boots
  /// again from the new bundle, and hosts that were mounting or live remount from their descriptors, as with
  /// `restart()`. Before the first boot, it only replaces what the next boot will use.
  ///
  /// In a development build of the library (the `dev` variant of the artifact), an app paired with a dev server
  /// loads that server's scripts instead, and `bundle` is what it falls back to when the server does not answer.
  /// A release build ignores pairing and never contacts a server.
  ///
  /// Called from an observer or delegate callback, or from code a JavaScript call reached (a host provider React called,
  /// a listener of a value JavaScript changed), it runs on the next main run-loop turn.
  public func configure(bundle: BundleSource, bootPolicy: BootPolicy = .lazy) {
    runOutsideJavaScript { [self] in
      if let development = engine.development,
        development.configure(runtime: self, fallback: bundle, bootPolicy: bootPolicy)
      {
        return
      }
      applyNow(bundle: bundle, bootPolicy: bootPolicy, content: .embedded)
    }
  }

  /// Applies a configuration chosen by the core's development loading: the dev server's scripts, or the app's own
  /// bundle when the server does not answer. Same rules as a later `configure(bundle:bootPolicy:)` call.
  /// `content` says which of the two `bundle` is, for `BootReport.loadedContent`.
  package func applyConfiguration(bundle: BundleSource, bootPolicy: BootPolicy, content: LoadedContent) {
    runOutsideJavaScript { [self] in applyNow(bundle: bundle, bootPolicy: bootPolicy, content: content) }
  }

  /// Runs a command that may destroy the runtime (`restart`, `configure`): like any app command (`Commands.run`), except
  /// that while JavaScript is on the stack it waits for the next main run-loop turn, so the runtime is never destroyed
  /// under the JavaScript call that reached the caller. Outside JavaScript the timing is unchanged.
  private func runOutsideJavaScript(_ command: @escaping () -> Void) {
    if Commands.runsNow && engine.isInsideJavaScriptEntry {
      BrownfieldLog.log("[brownfield] restart or configure was called inside a JavaScript call: it runs on the next main run-loop turn")
      Commands.enqueue(command)
    } else {
      Commands.run(command)
    }
  }

  private func applyNow(bundle: BundleSource, bootPolicy: BootPolicy, content: LoadedContent) {
    let replacing = self.bundle != nil && state != .notStarted
    self.bundle = bundle
    self.content = content
    self.policy = bootPolicy
    if replacing {
      BrownfieldLog.log("[brownfield] configuration replaced: booting again from the new bundle")
      restartNow()
    } else if bootPolicy == .eager || hasWaitingSurfaces {
      bootAndResume()
    }
  }

  /// Destroys the runtime and boots again with the same configuration.
  /// Hosts that were mounting or live remount from their descriptors.
  /// Called from an observer or delegate callback, or from code a JavaScript call reached (a host provider React called,
  /// a listener of a value JavaScript changed), it runs on the next main run-loop turn. Otherwise it runs before it returns.
  public func restart() {
    runOutsideJavaScript { [self] in restartNow() }
  }

  private func restartNow() {
    guard bundle != nil else { return }
    // Re-entrancy guard: commands never run inside a boot, but a restart reached from inside one waits for it.
    guard !bootInProgress else {
      Commands.enqueue { [self] in restartNow() }
      return
    }
    let active = activeSurfaces()
    for surface in active { surface.detachForRuntimeReplacement() }
    tearDown()
    bootAndResume()
    for surface in active { surface.openNow() }
  }

  /// Restarts the runtime on the next main run-loop turn, never inside the current call. For a development
  /// client's "Reload": it calls `Application.reloadRuntime()` from inside JavaScript, so the runtime must not be
  /// destroyed under that call. Development builds of the library forward that reload here themselves.
  ///
  /// Hosts that were mounting or live remount from their descriptors.
  public func restartOnNextTurn() {
    Commands.enqueue { [self] in restartNow() }
  }

  /// Asks the JavaScript runtime for a full garbage collection, on the main thread. The library calls it itself
  /// when the system posts a memory warning; call it to collect at a moment of your own.
  public func handleMemoryPressure() {
    engine.handleMemoryPressure()
  }

  /// A memory warning collects only when a booted runtime exists: before the first boot, during one and after a
  /// failed one there is nothing to collect, and the engine is not even looked up.
  private func systemDidWarnAboutMemory() {
    guard state == .ready else { return }
    engine.handleMemoryPressure()
  }

  // MARK: Listeners

  /// Adds a listener, held weakly; adding the same one twice adds it once.
  public func addListener(_ listener: any BrownfieldRuntimeListener) {
    listeners.removeAll { $0.listener == nil }
    guard !listeners.contains(where: { $0.listener === listener }) else { return }
    listeners.append(WeakListener(listener: listener))
  }

  public func removeListener(_ listener: any BrownfieldRuntimeListener) {
    listeners.removeAll { $0.listener == nil || $0.listener === listener }
  }

  private func liveListeners() -> [any BrownfieldRuntimeListener] { listeners.compactMap(\.listener) }

  // MARK: Surface activity

  /// Activity of the surface whose host holds this descriptor id, or nil when no host holds it.
  public func activity(ofSurface id: String) -> SurfaceActivity? { surfaces[id]?.surface?.activity }

  /// Process-wide order of activations. Never reset, not by `restart()` either.
  private var activationCounter: UInt64 = 0
  func nextActivationOrder() -> UInt64 {
    activationCounter += 1
    return activationCounter
  }

  /// True when `surface` holds its descriptor id.
  func holds(_ surface: SurfaceCore) -> Bool { surfaces[surface.descriptor.id]?.surface === surface }

  func surfaceActivityDidChange(_ surface: SurfaceCore) {
    guard holds(surface) else { return }  // a refused duplicate never speaks for the id
    notifyActivity(id: surface.descriptor.id, activity: surface.activity)
  }

  private func notifyActivity(id: String, activity: SurfaceActivity?) {
    Commands.transition {
      for listener in liveListeners() { listener.runtime(self, surface: id, didChange: activity) }
    }
  }

  // MARK: Used by hosts

  /// Runs stages 1-3 if needed and possible. Returns the stage timings as seen by the caller and the boot failure,
  /// or `.waiting` when the surface must wait for `configure` or for the boot in progress.
  func ensureReady(for surface: SurfaceCore) -> RuntimeReadiness {
    switch state {
    case .ready:
      return .ready(Self.alreadyDone)
    case .failed(let failure):
      return .failed(lastBootReport?.stages ?? Self.notReached, failure)
    case .booting:
      waiting[surface.descriptor.id] = WeakSurface(surface: surface)
      return .waiting
    case .notStarted:
      guard bundle != nil else {
        waiting[surface.descriptor.id] = WeakSurface(surface: surface)
        BrownfieldLog.log(
          "[brownfield] surface %@ (%@) is waiting for BrownfieldRuntime.configure(bundle:bootPolicy:)",
          surface.descriptor.id, surface.descriptor.name)
        return .waiting
      }
      let report = bootAndResume()
      if case .failed(let failure) = state { return .failed(report.stages, failure) }
      return .ready(report.stages)
    }
  }

  /// Forgets a failed runtime so the next open boots a new one (for boot causes).
  func discardFailedRuntime() {
    guard case .failed = state else { return }
    tearDown()
  }

  /// Registers `surface` under its descriptor id so JavaScript reports reach it. Returns false, and changes nothing,
  /// when another session holds the id: one in any state other than `described` or `closed`.
  func register(_ surface: SurfaceCore) -> Bool {
    surfaces = surfaces.filter { $0.value.surface != nil }
    let id = surface.descriptor.id
    if let holder = surfaces[id]?.surface, holder !== surface {
      switch holder.state {
      case .described, .closed: break
      case .mounting, .live, .failed, .suspended: return false
      }
    }
    let previous = surfaces[id]?.surface
    surfaces[id] = WeakSurface(surface: surface)
    // A new holder speaks for the id with the activity it already has (it may have appeared before registering).
    if previous !== surface { notifyActivity(id: id, activity: surface.activity) }
    return true
  }

  /// Removes `surface`'s registration, and only its own: a duplicate host that closes leaves the holder alone.
  func unregister(_ surface: SurfaceCore) {
    let id = surface.descriptor.id
    if let registered = surfaces[id]?.surface, registered !== surface {} else {
      let held = surfaces[id]?.surface === surface
      surfaces[id] = nil
      if held { notifyActivity(id: id, activity: nil) }
    }
    if let registered = waiting[id]?.surface, registered !== surface {} else { waiting[id] = nil }
  }

  // MARK: Reported by JavaScript, through the engine

  func reportReady(_ surfaceId: String) {
    Commands.transition { surfaces[surfaceId]?.surface?.jsReportedReady() }
  }

  func reportFailed(_ surfaceId: String, cause: SurfaceFailureReason, message: String) {
    Commands.transition {
      surfaces[surfaceId]?.surface?.jsReportedFailure(cause: cause, message: message)
    }
  }

  // MARK: Boot

  private static let alreadyDone = [BootStage.createHermes, .prepareBytecode, .evaluate].map {
    StageTiming(stage: $0, outcome: .alreadyDone)
  }
  static let notReached = [BootStage.createHermes, .prepareBytecode, .evaluate].map {
    StageTiming(stage: $0, outcome: .notReached)
  }

  private func activeSurfaces() -> [SurfaceCore] {
    surfaces.values.compactMap(\.surface).filter { $0.state == .mounting || $0.state == .live }
  }

  private var hasWaitingSurfaces: Bool {
    waiting.values.contains { $0.surface != nil }
  }

  /// Boots, then lets every surface that waited for this boot continue: mount, or fail with the boot failure.
  @discardableResult
  private func bootAndResume() -> BootReport {
    let report = boot()
    let failure: SurfaceFailure?
    if case .failed(let bootFailure) = state { failure = bootFailure } else { failure = nil }
    let resumed = waiting.values.compactMap(\.surface)
    waiting = [:]
    for surface in resumed { surface.runtimeDidFinishBoot(timings: report.stages, failure: failure) }
    return report
  }

  private func tearDown() {
    destroyRuntime()
    state = .notStarted
  }

  /// The only place a runtime is destroyed: tells the listeners first if one exists.
  private func destroyRuntime() {
    if hasRuntime {
      let ending = generation
      Commands.transition { for listener in liveListeners() { listener.runtimeWillDestroy(self, generation: ending) } }
    }
    hasRuntime = false
    engine.destroyRuntime()  // the core tells JavaScript first (EngineImpl)
  }

  @discardableResult
  private func boot() -> BootReport {
    precondition(!bootInProgress, "BrownfieldRuntime.boot() re-entered")
    bootInProgress = true
    defer { bootInProgress = false }
    var stages: [StageTiming] = []
    func finish(_ failure: SurfaceFailure?) -> BootReport {
      let reached = Set(stages.map(\.stage))
      for stage in [BootStage.createHermes, .prepareBytecode, .evaluate] where !reached.contains(stage) {
        stages.append(StageTiming(stage: stage, outcome: .notReached))
      }
      let report = BootReport(
        requestedPolicy: policy, appliedPolicy: policy == .idle ? .lazy : policy, stages: stages, loadedContent: content)
      lastBootReport = report
      if let failure {
        self.destroyRuntime()
        BrownfieldLog.log("[brownfield] boot failed: %@", failure.description)
        state = .failed(failure)
      } else {
        state = .ready
        let ready = generation
        Commands.transition { for listener in liveListeners() { listener.runtimeDidBecomeReady(self, generation: ready) } }
      }
      observer?.runtime(self, didFinishBoot: report)
      return report
    }
    func record(_ stage: BootStage, _ outcome: StageOutcome) {
      stages.append(StageTiming(stage: stage, outcome: outcome))
      switch outcome {
      case .ran(let ms), .failed(let ms): BrownfieldLog.log("[brownfield] stage=%@ ms=%.3f", stage.rawValue, ms)
      default: BrownfieldLog.log("[brownfield] stage=%@ %@", stage.rawValue, outcome.description)
      }
    }
    func failure(_ error: any Error, stage: BootStage) -> SurfaceFailure {
      let message = String(describing: error)
      let cause: SurfaceFailureReason = message.contains(Self.fingerprintMessage) ? .fingerprintMismatch : .evaluationError
      return SurfaceFailure(cause: cause, message: message, stage: stage)
    }

    guard let bundle else {
      return finish(SurfaceFailure(
        cause: .evaluationError, message: "BrownfieldRuntime.configure(bundle:bootPolicy:) was not called",
        stage: .createHermes))
    }
    let engine = self.engine

    // Stage 1: create Hermes and install Nitro (this also forgets the previous handlers). A failure here is not
    // contained on iOS.
    state = .booting(.createHermes)
    var start = CACurrentMediaTime()
    switch bundle {
    case .embedded(_, let resources): engine.createRuntime(resolvingFilesIn: resources)
    case .file, .scripts: engine.createRuntime(resolvingFilesIn: nil)
    }
    generation += 1
    hasRuntime = true
    record(.createHermes, .ran(durationMs: Self.ms(since: start)))

    /// Arbitrary files cannot be prepared separately: stages 2 and 3 run as one call per file.
    func evaluateScripts(_ files: [ScriptFile]) -> SurfaceFailure? {
      record(.prepareBytecode, .mergedInto(.evaluate))
      state = .booting(.evaluate)
      let start = CACurrentMediaTime()
      for script in files {
        guard FileManager.default.fileExists(atPath: script.file.path) else {
          record(.evaluate, .failed(durationMs: Self.ms(since: start)))
          return SurfaceFailure(
            cause: .bundleMissing, message: "No JavaScript bundle at \(script.file.path)", stage: .evaluate)
        }
        do {
          try engine.runJavaScript(fromFileURL: script.file, sourceURL: script.sourceURL)
        } catch {
          record(.evaluate, .failed(durationMs: Self.ms(since: start)))
          return failure(error, stage: .evaluate)
        }
      }
      record(.evaluate, .ran(durationMs: Self.ms(since: start)))
      return nil
    }

    switch bundle {
    case .embedded(let path, let resources):
      // Stage 2: the file must exist before the runtime is asked to load it.
      state = .booting(.prepareBytecode)
      start = CACurrentMediaTime()
      let url = resources.bundleURL.appendingPathComponent(path)
      guard FileManager.default.fileExists(atPath: url.path) else {
        record(.prepareBytecode, .failed(durationMs: Self.ms(since: start)))
        return finish(SurfaceFailure(
          cause: .bundleMissing, message: "No JavaScript bundle at \(url.path)", stage: .prepareBytecode))
      }
      do {
        try engine.prepareJavaScript(fromFile: path)
      } catch {
        record(.prepareBytecode, .failed(durationMs: Self.ms(since: start)))
        return finish(failure(error, stage: .prepareBytecode))
      }
      record(.prepareBytecode, .ran(durationMs: Self.ms(since: start)))

      // Stage 3: install the static framework, then evaluate the app bundle.
      state = .booting(.evaluate)
      start = CACurrentMediaTime()
      do {
        try engine.runPreparedJavaScript()
      } catch {
        record(.evaluate, .failed(durationMs: Self.ms(since: start)))
        return finish(failure(error, stage: .evaluate))
      }
      record(.evaluate, .ran(durationMs: Self.ms(since: start)))

    case .file(let url):
      if let failure = evaluateScripts([ScriptFile(file: url, sourceURL: url)]) { return finish(failure) }
    case .scripts(let files):
      if let failure = evaluateScripts(files) { return finish(failure) }
    }
    return finish(nil)
  }

  static func ms(since start: CFTimeInterval) -> Double {
    (CACurrentMediaTime() - start) * 1000
  }
}

private struct WeakSurface {
  weak var surface: SurfaceCore?
}

private struct WeakListener {
  weak var listener: (any BrownfieldRuntimeListener)?
}

/// Receives the engine's reports for the runtime. A separate object, so `BrownfieldRuntime` declares no conformance
/// to the package-only `EngineReports`.
@MainActor private final class RuntimeReports: EngineReports {
  unowned let runtime: BrownfieldRuntime

  init(runtime: BrownfieldRuntime) { self.runtime = runtime }

  func engineReportedReady(surfaceId: String) {
    runtime.reportReady(surfaceId)
  }

  func engineReportedFailure(surfaceId: String, cause: SurfaceFailureReason, message: String) {
    runtime.reportFailed(surfaceId, cause: cause, message: message)
  }
}
