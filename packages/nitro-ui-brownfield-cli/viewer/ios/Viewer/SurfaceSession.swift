import Combine
import Foundation
import UIKit
import ViewerArtifact

/// The open surface of the detail screen: the props last applied and the hosts showing it, in whichever frame.
///
/// Hosts are created from a descriptor restored from JSON (`SurfaceDescriptor.decode`), the public restore path of
/// the untyped descriptor; nothing constructs a surface by name. "Apply" sends the new props to every
/// open host with `updateProps(_:)`: the surface re-renders with the same id, without a remount.
final class SurfaceSession: ObservableObject {
  let name: String
  @Published private(set) var applied: SurfaceProps
  @Published var error: String?
  /// Per host id: how many mount reports it sent. One per mount, so it stays 1 across updates.
  @Published private(set) var mounts: [String: Int] = [:]
  @Published private(set) var states: [String: String] = [:]
  private var hosts: [String: WeakHost] = [:]

  init(name: String, props: SurfaceProps) {
    self.name = name
    applied = props
  }

  /// A descriptor with a new id for the applied props, through the public decode path.
  func makeDescriptor() -> SurfaceDescriptor? {
    let json: SurfaceValue = [
      "v": 1, "id": .string(UUID().uuidString.lowercased()), "name": .string(name), "props": .object(applied),
    ]
    do {
      return try SurfaceDescriptor.decode(Data(jsonText(json).utf8))
    } catch {
      self.error = "The descriptor was refused: \(error)"
      return nil
    }
  }

  func register(_ host: any SurfaceHost, frame: String) {
    hosts[host.descriptor.id] = WeakHost(host: host, frame: frame)
    states[host.descriptor.id] = "\(host.state)"
  }

  func unregister(_ host: any SurfaceHost) {
    hosts[host.descriptor.id] = nil
    host.close()
  }

  /// Updates the props of every open host. Returns false (and sets `error`) when the library refuses them.
  @discardableResult
  func apply(_ props: SurfaceProps) -> Bool {
    for entry in hosts.values {
      guard let host = entry.host else { continue }
      do {
        try host.updateProps(props)
      } catch {
        self.error = "updateProps was refused: \(error)"
        return false
      }
    }
    applied = props
    error = nil
    return true
  }

  /// Closes the hosts of the other frames: a list keeps its rows' views around after they leave the screen, so the
  /// frame switch closes them explicitly.
  func closeHosts(except frame: String) {
    for (id, entry) in hosts where entry.frame != frame {
      hosts[id] = nil
      entry.host?.close()
    }
  }

  var openHostIds: [String] { hosts.filter { $0.value.host != nil }.keys.sorted() }

  func didReport(_ timings: SurfaceTimings, frame: String) {
    mounts[timings.surfaceId, default: 0] += 1
    TimingsStore.shared.record(timings, surface: name, frame: frame)
  }

  func didChange(_ host: any SurfaceHost, to state: SurfaceState) {
    states[host.descriptor.id] = "\(state)"
  }

  private struct WeakHost {
    weak var host: (any SurfaceHost)?
    let frame: String
  }
}

/// Forwards one host's delegate callbacks to its session, tagged with the frame it is shown in.
final class HostObserver: NSObject, SurfaceHostDelegate {
  private weak var session: SurfaceSession?
  private let frame: String

  init(session: SurfaceSession, frame: String) {
    self.session = session
    self.frame = frame
  }

  func surfaceHost(_ host: any SurfaceHost, didChange state: SurfaceState) {
    session?.didChange(host, to: state)
  }

  func surfaceHost(_ host: any SurfaceHost, didReport timings: SurfaceTimings) {
    session?.didReport(timings, frame: frame)
  }
}

/// The boot stages of the runtime and the mount of every surface opened, as the library reports them
/// (`BrownfieldRuntimeObserver`, `SurfaceHostDelegate`); outcomes are shown as reported (`ran`, `mergedInto`, …).
final class TimingsStore: ObservableObject, BrownfieldRuntimeObserver {
  static let shared = TimingsStore()

  struct Mount: Identifiable {
    let id = UUID()
    let surface: String
    let frame: String
    let surfaceId: String
    let outcome: StageOutcome
  }

  @Published private(set) var boot: [StageTiming] = []
  @Published private(set) var runtimeState = "notStarted"
  @Published private(set) var mounts: [Mount] = []

  func runtime(_ runtime: BrownfieldRuntime, didChange state: RuntimeState) {
    runtimeState = "\(state)"
  }

  func runtime(_ runtime: BrownfieldRuntime, didFinishBoot report: BootReport) {
    boot = report.stages
  }

  func record(_ timings: SurfaceTimings, surface: String, frame: String) {
    if boot.isEmpty, let report = BrownfieldRuntime.shared.lastBootReport { boot = report.stages }
    mounts.insert(Mount(surface: surface, frame: frame, surfaceId: timings.surfaceId, outcome: timings.mount.outcome), at: 0)
  }
}

/// Extension point for the simulated host: a surface's calls to the app, answered with editable values generated from
/// the contract. Those calls belong to the channels between the app and the surfaces, which are not built yet: when the contract gains channels (`nuib.contract/1` `channels`), the viewer data will carry a form per
/// channel and an implementation of this protocol will answer each call from those values. Nothing implements it now.
protocol ViewerHostSimulator: AnyObject {
  /// Answers a call from a surface to the app on `channel` with the value the viewer's form holds for it.
  func answer(channel: String, request: SurfaceValue) -> SurfaceValue?
}
