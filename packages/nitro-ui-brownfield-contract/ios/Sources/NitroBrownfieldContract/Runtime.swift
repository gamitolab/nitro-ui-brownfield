import Foundation

/// The native line list, the value relays and the lifecycle handling. Confined to the
/// main thread. One shared instance; `bind(activity:lifecycle:)` is the single binding point.
@MainActor
package final class ContractRuntime {
  // MARK: Shared instance and binding point

  /// The runtime every entry point uses. Entry points reach it through `require`, which fails while it is unbound.
  package private(set) static var shared = ContractRuntime()

  /// Whether `bind` has run. Unbound, every entry point fails with `.runtimeGone` and a "not bound" sentence,
  /// as on Kotlin and JS: no line can exist before the thread rule and the lifecycle are known.
  package private(set) var isBound = false

  /// THE BINDING POINT. The binding to the base calls it with the base's signals before app code can reach `Contracts`. A later
  /// call swaps the ports in place: lines are kept, and relays re-resolve against the new signals.
  @discardableResult
  package static func bind(activity: any SurfaceActivitySource, lifecycle: any RuntimeLifecycleSource) -> ContractRuntime {
    shared.rebind(activity: activity, lifecycle: lifecycle)
    shared.isBound = true
    return shared
  }

  /// What joins the runtime to the base: `platformBinder`, which is `bindToBase()` (`ios/Base`) in the build
  /// that links the base and nil in the pure build (`ios/Package.swift`). The first entry made while unbound runs it,
  /// once, before doing anything else: every entry point (`Contracts`, the generated consumers through
  /// `ContractCall`, the generated adapters through `ContractCore`, a consumed value's `current` and `addListener`)
  /// calls `bindIfNeeded`, directly or through `require`, so in an app that links the base no line or listener
  /// exists unbound and app code never sees "not bound". Tests set it to bind fakes.
  package static var firstEntryBinder: (@MainActor () -> Void)? = platformBinder

  /// The bound runtime, or `.runtimeGone` ("not bound") for `contract` and `member`.
  package static func require(_ contract: String, member: String?) throws -> ContractRuntime {
    bindIfNeeded()
    guard shared.isBound else { throw notBound(contract, member: member) }
    return shared
  }

  /// Runs the first-entry binder once if the runtime is not bound yet. The single gate of every entry point.
  package static func bindIfNeeded() {
    guard !shared.isBound, let binder = firstEntryBinder else { return }
    firstEntryBinder = nil
    binder()
  }

  /// The failure of every entry point while unbound.
  nonisolated static func notBound(_ contract: String, member: String?) -> ContractError {
    ContractError(contract: contract, member: member, reason: .runtimeGone, sentence: RuntimeNames.Sentence.notBound(contract))
  }

  /// Tests only: a fresh shared runtime, with no lines, bound to `activity` and `lifecycle`.
  static func resetShared(activity: any SurfaceActivitySource, lifecycle: any RuntimeLifecycleSource) -> ContractRuntime {
    shared.unbind()
    shared = ContractRuntime(activity: activity, lifecycle: lifecycle)
    shared.isBound = true
    return shared
  }

  /// Tests only: a fresh shared runtime that was never bound.
  static func unbindForTests() {
    shared.unbind()
    shared = ContractRuntime()
  }

  // MARK: State

  enum Origin {
    case host(Any)
    case react(Any, generation: UInt64)
  }

  enum LineState {
    case provided
    case refused(bundleHash: String, binaryHash: String)
  }

  @MainActor
  final class Line {
    let id: UInt64
    let contract: String
    let scope: String?
    var enabled: Bool
    let origin: Origin
    let state: LineState
    /// React value sources started on this line, stopped when the line goes.
    var startedSources: [ObjectIdentifier: any StartedSource] = [:]

    init(id: UInt64, contract: String, scope: String?, enabled: Bool, origin: Origin, state: LineState) {
      self.id = id
      self.contract = contract
      self.scope = scope
      self.enabled = enabled
      self.origin = origin
      self.state = state
    }

    var isReact: Bool { if case .react = origin { return true } else { return false } }
    var generation: UInt64? { if case let .react(_, generation) = origin { return generation } else { return nil } }
    var isProvided: Bool { if case .provided = state { return true } else { return false } }
  }

  private var activity: any SurfaceActivitySource
  private var lifecycle: any RuntimeLifecycleSource
  private var cancels: [PortCancel] = []
  private var nextLineId: UInt64 = 1
  private(set) var lines: [Line] = []
  /// Contracts (and scopes) whose React lines a runtime loss removed; failures read `runtimeGone` until ready.
  private var goneLines: [(contract: String, scope: String?)] = []
  private var relays: [RelayKey: Relay] = [:]
  /// Host calls awaiting a React Promise member, by call id: the generation of the line and how to fail the call.
  private var pendingReactCalls: [UInt64: (generation: UInt64, fail: @MainActor () -> Void)] = [:]
  private var nextCallId: UInt64 = 1

  package init(activity: any SurfaceActivitySource = UnboundActivity(), lifecycle: any RuntimeLifecycleSource = UnboundLifecycle()) {
    self.activity = activity
    self.lifecycle = lifecycle
    observePorts()
  }

  private func observePorts() {
    cancels.append(activity.observeActivityChanges { [weak self] _ in self?.reattachAll() })
    cancels.append(lifecycle.observeLifecycle(
      willDestroy: { [weak self] generation in self?.runtimeWillDestroy(generation) },
      didBecomeReady: { [weak self] generation in self?.runtimeDidBecomeReady(generation) }
    ))
  }

  private func rebind(activity: any SurfaceActivitySource, lifecycle: any RuntimeLifecycleSource) {
    for cancel in cancels { cancel() }
    cancels = []
    self.activity = activity
    self.lifecycle = lifecycle
    observePorts()
    reattachAll()
  }

  private func unbind() {
    for cancel in cancels { cancel() }
    cancels = []
    for relay in relays.values { relay.detach() }
    relays = [:]
    for line in lines { stopSources(of: line, callingJS: false) }
    lines = []
  }

  var generation: UInt64 { lifecycle.generation }

  var pendingReactCallCount: Int { pendingReactCalls.count }

  // MARK: Adding and removing lines

  /// A host provider: one host line per contract, a later one replaces it.
  func addHostLine(contract: String, provider: Any) -> Line {
    removeLines(reattach: false) { $0.contract == contract && !$0.isReact }
    return append(contract: contract, scope: nil, enabled: true, origin: .host(provider), state: .provided)
  }

  /// A React provider. A module-level one replaces the previous module-level React line of the contract; a refused
  /// one replaces the refused line of the same contract and scope, as on Android.
  func addReactLine(contract: String, functions: Any, scope: String?, enabled: Bool, state: LineState) -> Line {
    let generation = self.generation
    switch state {
    case .provided where scope == nil:
      removeLines(reattach: false) { $0.contract == contract && $0.isReact && $0.scope == nil && $0.isProvided && $0.generation == generation }
    case .refused:
      removeLines(reattach: false) { $0.contract == contract && $0.scope == scope && !$0.isProvided }
    case .provided:
      break
    }
    return append(contract: contract, scope: scope, enabled: enabled, origin: .react(functions, generation: generation), state: state)
  }

  private func append(contract: String, scope: String?, enabled: Bool, origin: Origin, state: LineState) -> Line {
    let line = Line(id: nextLineId, contract: contract, scope: scope, enabled: enabled, origin: origin, state: state)
    nextLineId += 1
    lines.append(line)
    reattach(contract: contract)
    return line
  }

  func withdraw(lineId: UInt64) {
    removeLines { $0.id == lineId }
  }

  func setEnabled(lineId: UInt64, _ enabled: Bool) {
    guard let line = lines.first(where: { $0.id == lineId }), line.enabled != enabled else { return }
    line.enabled = enabled
    reattach(contract: line.contract)
  }

  /// `reattach: false` when a line is replaced: relays re-resolve once, after the new line is in (no value from a
  /// third line in between).
  private func removeLines(callingJS: Bool = true, reattach: Bool = true, where predicate: (Line) -> Bool) {
    let removed = lines.filter(predicate)
    guard !removed.isEmpty else { return }
    lines.removeAll(where: predicate)
    for line in removed { stopSources(of: line, callingJS: callingJS) }
    guard reattach else { return }
    for contract in Set(removed.map(\.contract)) { self.reattach(contract: contract) }
  }

  /// Records a React value source used through `line`, so the line's removal stops it.
  func start<T: Sendable>(_ source: JSValueSource<T>, on line: Line) {
    line.startedSources[ObjectIdentifier(source)] = source
  }

  private func stopSources(of line: Line, callingJS: Bool) {
    for source in line.startedSources.values { source.stop(callingJS: callingJS) }
    line.startedSources = [:]
  }

  // MARK: Resolution (the four resolution rules)

  enum Resolution {
    case success(Line)
    case failure(ContractError.Reason)

    var line: Line? { if case let .success(line) = self { return line } else { return nil } }
  }

  /// Picks the one line that answers. Reads only the list and the activity port; runs no provider code.
  func resolve(_ contract: String, _ target: ConsumerTarget) -> Resolution {
    let generation = self.generation
    let ofContract = lines.filter { $0.contract == contract }
    func live(_ line: Line) -> Bool { line.isProvided && (line.generation == nil || line.generation == generation) }
    func stale(_ line: Line) -> Bool { line.isProvided && line.generation != nil && line.generation != generation }
    // A refused line of the current generation turns "nobody" into a mismatch.
    let refused = ofContract.lazy.compactMap { line -> ContractError.Reason? in
      guard case let .refused(bundleHash, binaryHash) = line.state, line.generation == generation else { return nil }
      return .contractMismatch(bundleHash: bundleHash, binaryHash: binaryHash)
    }.last

    // Resolution rule 1: the app named the scope. Activity is not checked; disabled lines never answer.
    if case let .named(scope) = target {
      if let line = ofContract.filter({ live($0) && $0.enabled && $0.scope == scope }).max(by: { $0.id < $1.id }) {
        return .success(line)
      }
      if let refused { return .failure(refused) }
      let gone = goneLines.contains { $0.contract == contract && $0.scope == scope }
        || ofContract.contains { stale($0) && $0.enabled && $0.scope == scope }
      return .failure(gone ? .runtimeGone : .notProvidedHere(id: scope))
    }

    // Resolution rule 2: of the enabled lines whose scope is active, the scope that became active last; then the latest line.
    let active = ofContract.compactMap { line -> (line: Line, activatedAt: UInt64)? in
      guard live(line), line.enabled, let scope = line.scope,
            let state = activity.activity(ofSurface: scope), state.isActive else { return nil }
      return (line, state.activatedAt)
    }
    if let best = active.max(by: { ($0.activatedAt, $0.line.id) < ($1.activatedAt, $1.line.id) }) {
      return .success(best.line)
    }

    // Resolution rule 3: a module-level line, the latest of either side.
    if let line = ofContract.filter({ live($0) && $0.enabled && $0.scope == nil }).max(by: { $0.id < $1.id }) {
      return .success(line)
    }

    // Resolution rule 4: nobody; the cause says why.
    if let refused { return .failure(refused) }
    let gone = goneLines.contains { $0.contract == contract } || ofContract.contains { stale($0) && $0.enabled }
    return .failure(gone ? .runtimeGone : .noProvider)
  }

  // MARK: Calls in flight to React

  /// Runs `body` (a host call awaiting a React Promise member of `generation`) so that will-destroy of that generation
  /// fails it with `.runtimeGone`. The caller resumes exactly once: with the body's result, or with the failure,
  /// whichever comes first; a later settle is dropped.
  func trackReactCall<R: Sendable>(
    generation: UInt64, contract: String, member: String, _ body: @escaping @MainActor () async throws -> R
  ) async throws -> R {
    let id = nextCallId
    nextCallId += 1
    let once = ResumeOnce<R>()
    return try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<R, any Error>) in
      MainActor.assumeIsolated {
        once.continuation = continuation
        pendingReactCalls[id] = (generation, {
          once.resume(with: .failure(ContractError(contract: contract, member: member, reason: .runtimeGone)))
        })
        Task { @MainActor [weak self] in
          let result: Result<R, any Error>
          do { result = .success(try await body()) } catch { result = .failure(error) }
          self?.pendingReactCalls[id] = nil
          once.resume(with: result)
        }
      }
    }
  }

  /// Resumes a continuation once; later results are dropped.
  @MainActor
  final class ResumeOnce<R: Sendable> {
    var continuation: CheckedContinuation<R, any Error>?

    func resume(with result: Result<R, any Error>) {
      guard let continuation else { return }
      self.continuation = nil
      continuation.resume(with: result)
    }
  }

  private func failPendingReactCalls(of generation: UInt64) {
    let failing = pendingReactCalls.filter { $0.value.generation <= generation }
    for (id, call) in failing.sorted(by: { $0.key < $1.key }) {
      pendingReactCalls[id] = nil
      call.fail()
    }
  }

  // MARK: Lifecycle

  private func runtimeWillDestroy(_ generation: UInt64) {
    failPendingReactCalls(of: generation)
    let react = lines.filter(\.isReact)
    goneLines.append(contentsOf: react.filter(\.isProvided).map { ($0.contract, $0.scope) })
    for relay in relays.values { relay.dropJSListeners() }
    removeLines(callingJS: false) { $0.isReact }
    dropEmptyRelays()
    reattachAll()
  }

  private func runtimeDidBecomeReady(_ generation: UInt64) {
    goneLines = []
    reattachAll()
  }

  // MARK: Relays

  func relay(for key: RelayKey, make: () -> Relay) -> Relay {
    if let existing = relays[key] { return existing }
    let relay = make()
    relays[key] = relay
    return relay
  }

  /// Removes one listener; a relay left with none is dropped with its upstream subscription.
  func removeListener(_ token: UInt64, from key: RelayKey) {
    guard let relay = relays[key] else { return }
    relay.remove(token)
    guard relay.isEmpty else { return }
    relay.detach()
    relays[key] = nil
  }

  private func dropEmptyRelays() {
    for (key, relay) in relays where relay.isEmpty {
      relay.detach()
      relays[key] = nil
    }
  }

  var relayCount: Int { relays.count }
  func relayFor(_ key: RelayKey) -> Relay? { relays[key] }

  private func reattach(contract: String) {
    for relay in relays.values where relay.key.contract == contract { relay.reattach(notify: true) }
  }

  private func reattachAll() {
    for relay in relays.values { relay.reattach(notify: true) }
  }
}
