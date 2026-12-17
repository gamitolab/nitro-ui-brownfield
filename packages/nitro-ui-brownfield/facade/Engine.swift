internal import Darwin
public import Foundation
public import UIKit

// The boundary between the facade (this module, pure Swift) and the core that holds the JavaScript engine (the
// unpublished `NitroBrownfieldCore` module, built with C++ interop). The core imports this module and implements
// `Engine`; this module never imports the core. Everything here is `package`: the core sits in the same package, and
// no line of it reaches the published `.swiftinterface`.

/// What the facade needs from the engine. The facade decides when each step runs (boot stages, surface transitions,
/// re-entrancy); the engine only runs it. Implemented by the core, never by an app.
@MainActor package protocol Engine: AnyObject {
  /// Receives what the app bundle's JavaScript reports about its surfaces.
  var reports: (any EngineReports)? { get set }

  /// Stage 1: creates the JavaScript runtime with Nitro installed, resolving bundle files against `bundle` (nil: the
  /// main bundle). Forgets any previous runtime and surface handlers.
  func createRuntime(resolvingFilesIn bundle: Bundle?)
  /// Stage 2 of an embedded bundle: loads and prepares `path`, resolved against the runtime's bundle.
  func prepareJavaScript(fromFile path: String) throws
  /// Stage 3 of an embedded bundle: evaluates what stage 2 prepared.
  func runPreparedJavaScript() throws
  /// Stages 2 and 3 of a local file, as one call.
  func runJavaScript(fromFileURL fileURL: URL, sourceURL: URL) throws
  /// Tells JavaScript the runtime will be destroyed (synchronously), then drops the surface handlers, then the runtime.
  func destroyRuntime()
  func handleMemoryPressure()
  /// True while JavaScript of the current runtime is on the stack: the caller runs inside a JavaScript entry (a call
  /// from JavaScript into native code, a callback native code made into JavaScript, or a job of the runtime's
  /// checkpoint). Destroying the runtime then would destroy it under that call, so `restart()` and a replacing
  /// `configure` wait for the next main run-loop turn instead. False when there is no runtime.
  var isInsideJavaScriptEntry: Bool { get }

  /// True once the app bundle installed its surface handlers (it imported `nitro-ui-brownfield`).
  var hasSurfaceHandlers: Bool { get }
  /// Stage 4, first half: a renderer controller for one surface.
  func makeSurfaceController() throws -> any EngineSurfaceController
  /// Stage 4: asks JavaScript to render `name` into `controller`. The first commit, and so its report, may arrive
  /// during this call or later.
  func mount(surfaceId: String, name: String, propsJson: String, in controller: any EngineSurfaceController) throws
  func update(surfaceId: String, propsJson: String) throws
  func unmount(surfaceId: String) throws
  /// Tells JavaScript a mounted surface's activity (`SurfaceRegistry.installObservers`). Delivered in call order; never throws.
  func sendSurfaceActivity(surfaceId: String, isActive: Bool)

  /// Development loading. Present only in a development build of the core: the `dev` variant of the binary, or a
  /// Debug source build. Nil in a release build, which never reads a pairing and never contacts a server.
  var development: (any EngineDevelopment)? { get }
}

/// Development loading behind the boundary (the dev variant): a development build starts from the app's own bundle unless
/// it finds a dev server (launch argument, pairing file, or the URL recorded in the `dev` artifact) that answers a
/// short probe; then it loads the server's scripts instead.
@MainActor package protocol EngineDevelopment: AnyObject {
  /// Called with every `configure(bundle:bootPolicy:)`, before anything is applied. Returns false when there is no dev
  /// server to try: the runtime then applies `fallback` at once, with no network access and no wait. Returns true when it
  /// takes over: it applies a configuration later through `BrownfieldRuntime.applyConfiguration(bundle:bootPolicy:content:)`,
  /// either the dev server's scripts or `fallback` (with a notice that gives the cause).
  func configure(runtime: BrownfieldRuntime, fallback: BundleSource, bootPolicy: BootPolicy) -> Bool
}

/// A renderer controller a surface renders into. The facade only embeds its view controller.
package protocol EngineSurfaceController: AnyObject {
  var viewController: UIViewController { get }
}

/// What JavaScript reports about a surface, delivered by the engine on the main thread.
@MainActor package protocol EngineReports: AnyObject {
  func engineReportedReady(surfaceId: String)
  func engineReportedFailure(surfaceId: String, cause: SurfaceFailureReason, message: String)
}

/// Obtains the engine once, through the C function `nuib_make_engine` the core exports.
@MainActor enum EngineEntry {
  static let engine: any Engine = load()

  private static func load() -> any Engine {
    // RTLD_DEFAULT: the core is linked into the same image as this module (the library binary, or the app).
    guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "nuib_make_engine") else {
      fatalError("nitro-ui-brownfield: the engine entry point nuib_make_engine is missing from the binary")
    }
    typealias MakeEngine = @convention(c) () -> UnsafeMutableRawPointer
    let make = unsafeBitCast(symbol, to: MakeEngine.self)
    let object = Unmanaged<AnyObject>.fromOpaque(make()).takeRetainedValue()
    guard let engine = object as? any Engine else {
      fatalError("nitro-ui-brownfield: nuib_make_engine returned \(type(of: object)), not an Engine")
    }
    return engine
  }
}
