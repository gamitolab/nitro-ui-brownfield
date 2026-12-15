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
///
/// Active (`BrownfieldRuntime.activity(ofSurface:)`) from `viewDidAppear` to `viewWillDisappear`. A subclass that
/// overrides those methods must call `super`, as UIKit requires.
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

  open override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    core.setAppeared(true)
  }

  open override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    core.setAppeared(false, coveredByPresentation: isCoveredByPresentation(self))
  }

  public func updateProps(_ props: SurfaceProps) throws { try core.updateProps(props) }
  public func retry() { core.retry() }
  public func close() { core.close() }
}

/// Embedded block. Opens on the first didMoveToWindow with a window, and mounts once it has a size.
/// Removal from the window does NOT close it; close() or deinit does (a close in deinit still reports `closed`).
///
/// Active (`BrownfieldRuntime.activity(ofSurface:)`) between `viewDidAppear` and `viewWillDisappear` of its nearest
/// view controller, and inactive while out of a window. Scrolling it off screen does not change that.
public final class SurfaceHostView: UIView, SurfaceHost {
  private let core: SurfaceCore
  private var opened = false
  /// Receives the nearest view controller's appearance callbacks for this block.
  private let appearanceProxy = AppearanceProxyController()

  public init(descriptor: SurfaceDescriptor, runtime: BrownfieldRuntime = .shared) {
    core = SurfaceCore(descriptor: descriptor, runtime: runtime)
    super.init(frame: .zero)
    core.owner = self
    core.attach(container: self)
    appearanceProxy.onAppearance = { [weak self] appeared, covered in
      self?.core.setAppeared(appeared, coveredByPresentation: covered)
    }
  }

  @available(*, unavailable)
  public required init?(coder: NSCoder) {
    fatalError("SurfaceHostView is created in code")
  }

  isolated deinit {
    // The proxy is a child of the nearest view controller, which outlives this view: release it there.
    if appearanceProxy.parent != nil {
      appearanceProxy.willMove(toParent: nil)
      appearanceProxy.removeFromParent()
    }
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
    let nearest = window == nil ? nil : nearestViewController()
    if window == nil {
      core.setAppeared(false)  // left the window: inactive (no UIKit callback is guaranteed)
    } else if let nearest, appearanceProxy.parent !== nearest {
      // Re-parented only when the nearest controller changes, so window churn during a push does not move it.
      if appearanceProxy.parent != nil {
        appearanceProxy.willMove(toParent: nil)
        appearanceProxy.view.removeFromSuperview()
        appearanceProxy.removeFromParent()
      }
      nearest.addChild(appearanceProxy)
      addSubview(appearanceProxy.view)
      appearanceProxy.didMove(toParent: nearest)
    }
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

/// Child of an embedded block's nearest view controller, only to receive that controller's appearance callbacks.
private final class AppearanceProxyController: UIViewController {
  /// Appeared, and for a disappearance whether a full-screen presentation covers the controller.
  var onAppearance: ((Bool, Bool) -> Void)?

  override func loadView() {
    let view = UIView(frame: .zero)
    view.isHidden = true
    view.isUserInteractionEnabled = false
    self.view = view
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    onAppearance?(true, false)
  }

  override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    onAppearance?(false, isCoveredByPresentation(self))
  }
}

/// Whether `controller` disappears because a view controller is presented over it full screen (a sheet leaves it on
/// screen, so it never gets here): it and its ancestors stay in place, and one of them presents a controller that is
/// not being dismissed. A pop, a removal or its own dismissal is not a cover. The counterpart of an Activity-wide pause
/// on Android, so the surface keeps its activation order for the dismissal.
@MainActor
func isCoveredByPresentation(_ controller: UIViewController) -> Bool {
  var current: UIViewController? = controller
  while let candidate = current {
    if candidate.isMovingFromParent || candidate.isBeingDismissed { return false }
    if let presented = candidate.presentedViewController, !presented.isBeingDismissed { return true }
    current = candidate.parent
  }
  return false
}
