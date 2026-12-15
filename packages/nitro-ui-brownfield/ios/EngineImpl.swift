internal import Foundation
internal import NitroModules
internal import NitroBrownfield
internal import NitroUIRenderer
internal import NitroUIRuntime
internal import UIKit

/// The JavaScript handlers `nitro-ui-brownfield` installs when the app bundle imports it.
struct SurfaceHandlers {
  let mount: any Callback<(SurfaceMountRequest, any HybridViewControllerSpec), Void>
  let update: any Callback<(String, String), Void>
  let unmount: any Callback<(String), Void>
}

/// The JavaScript observers the app bundle installs (`SurfaceRegistry.installObservers`).
struct RuntimeObservers {
  let activityChanged: any Callback<(String, Bool), Void>
  let runtimeWillDestroy: any Callback<(), Void>
}

/// The core side of the facade's engine boundary: the one Hermes runtime of the process (`JSRuntime`), the renderer
/// controllers surfaces render into, and the handlers the app bundle installs through the `SurfaceRegistry` Nitro
/// spec. The facade's `BrownfieldRuntime` and `SurfaceCore` decide when each of these runs; this type only runs it.
@MainActor final class EngineImpl: Engine {
  /// The only instance: `HybridSurfaceRegistry` reaches it from JavaScript, the facade through `nuib_make_engine`.
  static let shared = EngineImpl()

  weak var reports: (any EngineReports)?
  private var jsRuntime: JSRuntime?
  private var prepared: PreparedJavaScript?
  private(set) var handlers: SurfaceHandlers?
  private(set) var observers: RuntimeObservers?
  /// Stage-3 calls of this engine in progress: JavaScript of the app bundle is running.
  private var evaluating = 0
  /// Stage 3 ran at least once on the current runtime: from then on JavaScript can be on the stack in any call.
  private var evaluated = false

  private init() {}

  var hasSurfaceHandlers: Bool { handlers != nil }

  // MARK: Runtime (boot stages 1-3)

  func createRuntime(resolvingFilesIn bundle: Bundle?) {
    handlers = nil
    observers = nil
    prepared = nil
    evaluated = false
    // Retained before evaluation: the bundle calls back into SurfaceRegistry.installHandlers while it runs.
    jsRuntime = bundle.map { JSRuntime(bundle: $0) } ?? JSRuntime()
  }

  func prepareJavaScript(fromFile path: String) throws {
    prepared = try runtime().prepareJavaScript(fromFile: path)
  }

  func runPreparedJavaScript() throws {
    guard let prepared else { preconditionFailure("runPreparedJavaScript() without prepareJavaScript(fromFile:)") }
    self.prepared = nil
    try evaluate { _ = try runtime().runPreparedJavaScript(preparedJavaScript: prepared) }
  }

  func runJavaScript(fromFileURL fileURL: URL, sourceURL: URL) throws {
    try evaluate { _ = try runtime().runJavaScript(fromFileURL: fileURL, sourceURL: sourceURL) }
  }

  private func evaluate(_ body: () throws -> Void) throws {
    evaluating += 1
    defer {
      evaluating -= 1
      evaluated = true
    }
    try body()
  }

  func destroyRuntime() {
    // Synchronously, while JavaScript is alive and before the handlers are dropped.
    if let observers {
      do {
        try observers.runtimeWillDestroy.callSync()
      } catch {
        Self.log("[brownfield] runtimeWillDestroy threw: %@", String(describing: error))
      }
    }
    observers = nil
    handlers = nil
    prepared = nil
    evaluated = false
    jsRuntime = nil
  }

  func handleMemoryPressure() {
    jsRuntime?.handleMemoryPressure()
  }

  /// Whether JavaScript of the current runtime is on the stack (`Engine.isInsideJavaScriptEntry`).
  ///
  /// Nitro UI 0.6.1 does not expose this: the runtime's dispatcher counts its JavaScript entries privately and, in a
  /// debug build, asserts the count is zero when the runtime is destroyed. So the engine asks the dispatcher by behaviour
  /// (`JavaScriptEntryProbe`). Before the app bundle first runs on a runtime no JavaScript can be on the stack, and
  /// while the engine itself runs it, it is.
  var isInsideJavaScriptEntry: Bool {
    guard let jsRuntime else { return false }
    if evaluating > 0 { return true }
    guard evaluated else { return false }
    return JavaScriptEntryProbe.isInsideEntry(of: jsRuntime)
  }

  private func runtime() -> JSRuntime {
    guard let jsRuntime else { preconditionFailure("the engine has no runtime: createRuntime(resolvingFilesIn:) first") }
    return jsRuntime
  }

  // MARK: Surfaces (stage 4)

  func makeSurfaceController() throws -> any EngineSurfaceController {
    try HybridViewController()
  }

  func mount(surfaceId: String, name: String, propsJson: String, in controller: any EngineSurfaceController) throws {
    guard let handlers, let controller = controller as? HybridViewController else { return }
    let request = SurfaceMountRequest(surfaceId: surfaceId, name: name, propsJson: propsJson)
    try handlers.mount.callSync(request, controller)
  }

  func update(surfaceId: String, propsJson: String) throws {
    try handlers?.update.callSync(surfaceId, propsJson)
  }

  func unmount(surfaceId: String) throws {
    try handlers?.unmount.callSync(surfaceId)
  }

  func sendSurfaceActivity(surfaceId: String, isActive: Bool) {
    observers?.activityChanged.callAndForget(surfaceId, isActive)
  }

  // MARK: Development

  /// Compiled only into development builds (`DEBUG`: the dev variant of the binary, or a Debug source build). A
  /// release build has no development loading at all.
  var development: (any EngineDevelopment)? {
    #if DEBUG
    DevelopmentLoader.shared
    #else
    nil
    #endif
  }

  // MARK: Called by HybridSurfaceRegistry (JavaScript)

  func install(_ handlers: SurfaceHandlers) {
    self.handlers = handlers
  }

  func install(_ observers: RuntimeObservers) {
    self.observers = observers
  }

  /// The core cannot reach the facade's internal log; Debug builds log like it, Release builds stay silent.
  private static func log(_ format: String, _ arguments: CVarArg...) {
    #if DEBUG
    withVaList(arguments) { NSLogv(format, $0) }
    #endif
  }

  func reportReady(_ surfaceId: String) {
    reports?.engineReportedReady(surfaceId: surfaceId)
  }

  func reportFailed(_ report: SurfaceFailureReport) {
    reports?.engineReportedFailure(
      surfaceId: report.surfaceId, cause: SurfaceFailureReason(report.cause), message: report.message)
  }
}

/// The renderer's controller is what a surface renders into; the facade sees only its `UIViewController`.
extension HybridViewController: @retroactive EngineSurfaceController {}

extension SurfaceFailureReason {
  /// Maps a cause JavaScript reported through the Nitro spec (the generated `SurfaceFailureCause`).
  init(_ reported: SurfaceFailureCause) {
    switch reported {
    case .bundleMissing: self = .bundleMissing
    case .fingerprintMismatch: self = .fingerprintMismatch
    case .evaluationError: self = .evaluationError
    case .surfaceNotRegistered: self = .surfaceNotRegistered
    case .renderException: self = .renderException
    }
  }
}

/// The C entry point the facade looks up once (`dlsym`). Returns the engine +1 retained; the facade owns that
/// reference.
@_cdecl("nuib_make_engine")
public func nuibMakeEngine() -> UnsafeMutableRawPointer {
  MainActor.assumeIsolated {
    Unmanaged.passRetained(EngineImpl.shared as AnyObject).toOpaque()
  }
}
