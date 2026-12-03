public import UIKit

/// A native container that shows one React surface.
@MainActor public protocol SurfaceHost: AnyObject {
  var descriptor: SurfaceDescriptor { get }
  var state: SurfaceState { get }
  var delegate: (any SurfaceHostDelegate)? { get set }
  /// Optional native view shown while failed. Nil leaves the container empty.
  var fallbackView: UIView? { get set }
  /// Throws SurfaceDescriptorError; ignored (no throw) once closed. While failed, valid props are kept and the
  /// next `retry()` mounts with them.
  func updateProps(_ props: SurfaceProps) throws
  /// No-op unless failed. Deferred to the next main run-loop turn when called from a library callback.
  func retry()
  /// Idempotent. Deferred to the next main run-loop turn when called from a library callback.
  func close()
}

/// Receives a host's state changes and timing reports, synchronously and in order, on the main thread.
///
/// The callbacks run inside the library's own transitions. A command issued from them (`retry()`, `close()` or
/// `updateProps(_:)` on any host, placing a host so it opens, or `restart()` / `configure(bundle:bootPolicy:)` on the
/// runtime) is not run inside the transition: it is deferred to the next main run-loop turn, in call order. So
/// `host.retry()` from `didChange(.failed)` retries once per turn with a flat stack, and `host.close()` there leaves
/// the host `closed` with no fallback shown. `updateProps(_:)` still validates, and throws, at once.
@MainActor public protocol SurfaceHostDelegate: AnyObject {
  func surfaceHost(_ host: any SurfaceHost, didChange state: SurfaceState)
  func surfaceHost(_ host: any SurfaceHost, didReport timings: SurfaceTimings)
}

/// Full-screen surface. Opens in viewDidLoad. Closes on close() or deinit; a close in deinit still tells
/// the delegate `closed`, through a stand-in host with the same descriptor.
open class SurfaceViewController: UIViewController, SurfaceHost {
  private let core: SurfaceCore

  public init(descriptor: SurfaceDescriptor, runtime: BrownfieldRuntime = .shared) {
    core = SurfaceCore(descriptor: descriptor, runtime: runtime)
    super.init(nibName: nil, bundle: nil)
    core.owner = self
  }

  @available(*, unavailable)
  public required init?(coder: NSCoder) {
    fatalError("SurfaceViewController is created in code")
  }

  isolated deinit {
    core.close()
  }

  public var descriptor: SurfaceDescriptor { core.descriptor }
  public var state: SurfaceState { core.state }
  public var delegate: (any SurfaceHostDelegate)? {
    get { core.delegate }
    set { core.delegate = newValue }
  }
  public var fallbackView: UIView? {
    get { core.fallbackView }
    set { core.fallbackView = newValue }
  }

  open override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    core.attach(container: view)
    core.setParent(self)
    core.open()
  }

  open override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    core.containerDidLayout()
  }

  public func updateProps(_ props: SurfaceProps) throws { try core.updateProps(props) }
  public func retry() { core.retry() }
  public func close() { core.close() }
}

/// Embedded block. Opens on the first didMoveToWindow with a window, and mounts once it has a size.
/// Removal from the window does NOT close it; close() or deinit does (a close in deinit still reports `closed`).
public final class SurfaceHostView: UIView, SurfaceHost {
  private let core: SurfaceCore
  private var opened = false

  public init(descriptor: SurfaceDescriptor, runtime: BrownfieldRuntime = .shared) {
    core = SurfaceCore(descriptor: descriptor, runtime: runtime)
    super.init(frame: .zero)
    core.owner = self
    core.attach(container: self)
  }

  @available(*, unavailable)
  public required init?(coder: NSCoder) {
    fatalError("SurfaceHostView is created in code")
  }

  isolated deinit {
    core.close()
  }

  public var descriptor: SurfaceDescriptor { core.descriptor }
  public var state: SurfaceState { core.state }
  public var delegate: (any SurfaceHostDelegate)? {
    get { core.delegate }
    set { core.delegate = newValue }
  }
  public var fallbackView: UIView? {
    get { core.fallbackView }
    set { core.fallbackView = newValue }
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    // The renderer controller is a child of the nearest view controller while the view is in a window,
    // so traits and safe areas propagate to it.
    core.setParent(window == nil ? nil : nearestViewController())
    guard window != nil, !opened else { return }
    opened = true
    core.open()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    core.containerDidLayout()
  }

  public func updateProps(_ props: SurfaceProps) throws { try core.updateProps(props) }
  public func retry() { core.retry() }
  public func close() { core.close() }

  private func nearestViewController() -> UIViewController? {
    var responder: UIResponder? = next
    while let current = responder {
      if let controller = current as? UIViewController { return controller }
      responder = current.next
    }
    return nil
  }
}
