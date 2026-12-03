import SwiftUI
import UIKit
import ViewerArtifact

/// Full screen: a `SurfaceViewController`, the library's full-screen host.
struct ScreenFrame: UIViewControllerRepresentable {
  let session: SurfaceSession

  final class Coordinator {
    var observer: HostObserver?
    weak var session: SurfaceSession?
  }

  func makeCoordinator() -> Coordinator { Coordinator() }

  func makeUIViewController(context: Context) -> UIViewController {
    guard let descriptor = session.makeDescriptor() else { return UIViewController() }
    let controller = SurfaceViewController(descriptor: descriptor)
    let observer = HostObserver(session: session, frame: TestFrame.screen.rawValue)
    context.coordinator.observer = observer
    context.coordinator.session = session
    controller.delegate = observer
    DispatchQueue.main.async { session.register(controller, frame: TestFrame.screen.rawValue) }
    return controller
  }

  func updateUIViewController(_ controller: UIViewController, context: Context) {}

  static func dismantleUIViewController(_ controller: UIViewController, coordinator: Coordinator) {
    guard let host = controller as? SurfaceViewController else { return }
    if let session = coordinator.session { session.unregister(host) } else { host.close() }
  }
}

/// A block inside a native screen with the width and height chosen in the viewer. The size shown is the size the
/// native layout gave the host; the public API reports no measured content size.
struct BlockFrame: View {
  let session: SurfaceSession
  let width: Double
  let height: Double

  var body: some View {
    VStack(spacing: 4) {
      HostViewRepresentable(session: session, frame: TestFrame.block.rawValue)
        .frame(width: width, height: height)
        .border(Color.accentColor.opacity(0.6))
        .accessibilityIdentifier("viewer.block")
      Text("Host size \(Int(width)) × \(Int(height)) pt · content size: not reported by the public API")
        .font(.caption2)
        .foregroundColor(.secondary)
        .accessibilityIdentifier("viewer.block.size")
    }
  }
}

/// A cell of a native list: one host per row.
struct CellFrame: View {
  let session: SurfaceSession
  let index: Int

  var body: some View {
    HostViewRepresentable(session: session, frame: "\(TestFrame.cell.rawValue)")
  }
}

/// A `SurfaceHostView`, the library's embedded host, opened from a restored descriptor.
struct HostViewRepresentable: UIViewRepresentable {
  let session: SurfaceSession
  let frame: String

  final class Coordinator {
    var observer: HostObserver?
    weak var session: SurfaceSession?
  }

  func makeCoordinator() -> Coordinator { Coordinator() }

  func makeUIView(context: Context) -> UIView {
    guard let descriptor = session.makeDescriptor() else { return UIView() }
    let host = SurfaceHostView(descriptor: descriptor)
    let observer = HostObserver(session: session, frame: frame)
    context.coordinator.observer = observer
    context.coordinator.session = session
    host.delegate = observer
    let label = UILabel()
    label.text = "\(session.name) failed to mount"
    label.textAlignment = .center
    host.fallbackView = label
    // Registered on the next turn: SwiftUI is building views and must not see a published change now.
    DispatchQueue.main.async { session.register(host, frame: frame) }
    return host
  }

  func updateUIView(_ view: UIView, context: Context) {}

  static func dismantleUIView(_ view: UIView, coordinator: Coordinator) {
    guard let host = view as? SurfaceHostView else { return }
    if let session = coordinator.session { session.unregister(host) } else { host.close() }
  }
}
