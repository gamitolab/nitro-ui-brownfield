#if DEBUG
internal import Foundation
internal import NitroBrownfield
internal import NitroUIDev
// Public: the UIResponder conformance at the end of this file is public by nature. The core is never published, so
// nothing of this reaches an interface.
public import NitroUIRenderer
public import UIKit

// Development loading, compiled only into development builds of the core: the `dev` variant of the binary
// (`nuib package --variant dev`) and Debug source builds. A release build contains none of this file.
//
// Pairing state machine:
//   configure(bundle:) ─ no server ────────────────────────────► the app's bundle at once (no network, no wait)
//                      └ server ─► probing ─ no answer (≤ 2 s)   ► unreachable: the app's bundle + notice with cause
//                                          └ answers ─► connecting ─ scripts ready ► connected: scripts, eager boot
//                                                                  └ no answer ────► unreachable
//   unreachable ─ Retry ─► probing                   (a success replaces the configuration: the runtime reboots)
//   connected ─ dev client "Reload" ─► download again ─► restart on the next turn with the new scripts
//                                     └ no answer ─────► unreachable
//
// The server comes from, in this order: the launch argument, the pairing file, the URL `nuib package --variant
// dev` recorded in the framework's Info.plist (`NitroUIBrownfieldDevServerURL`). `off` in the first two means no server.

/// Where the pairing is stored. A pairing is written from outside the app (`nuib link` and the pairing file are the
/// advanced flow); the library only reads it, at `configure` time.
enum DevelopmentPairing {
  /// The launch argument (`-NitroBrownfieldDevServer <url>`), read before the file; `off` means no server, whatever
  /// else is stored. For UI tests and Xcode schemes.
  static let argument = "NitroBrownfieldDevServer"

  /// `Library/Application Support/nitro-ui-brownfield/dev-server`: one line, the dev server's URL.
  static var file: URL {
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("nitro-ui-brownfield", isDirectory: true)
      .appendingPathComponent("dev-server")
  }

  static func read() -> DevelopmentServerSource.Resolution {
    DevelopmentServerSource.resolve(
      argument: UserDefaults.standard.string(forKey: argument),
      pairingFile: try? String(contentsOf: file, encoding: .utf8),
      // The packaged core is its own framework; in a source build this is the app, which records nothing.
      recorded: DevelopmentServerSource.recordedURL(in: Bundle(for: DevelopmentLoader.self)))
  }
}

/// Owns development loading for the one runtime of the process.
@MainActor final class DevelopmentLoader: EngineDevelopment {
  static let shared = DevelopmentLoader()

  enum Phase: Equatable {
    case notPaired
    /// The short check before loading. Shows nothing, so an app without a server never flashes an indicator.
    case probing(URL)
    case connecting(URL)
    case connected(URL)
    case unreachable(URL, cause: String)
  }

  private(set) var phase: Phase = .notPaired {
    didSet { DevelopmentOverlay.shared.show(phase) }
  }
  private weak var runtime: BrownfieldRuntime?
  private var fallback: BundleSource?
  private var policy: BootPolicy = .lazy
  /// The paired server, read once per process at the first `configure`.
  private var server: URL?
  private var pairingRead = false
  /// Increases with every download, so a late answer to an older one is dropped.
  private var generation = 0

  private init() {}

  // MARK: EngineDevelopment

  func configure(runtime: BrownfieldRuntime, fallback: BundleSource, bootPolicy: BootPolicy) -> Bool {
    self.runtime = runtime
    self.fallback = fallback
    self.policy = bootPolicy
    if !pairingRead {
      pairingRead = true
      switch DevelopmentPairing.read() {
      case .none:
        log("no dev server; using the app's bundle")
        return false
      case .invalid(let text, let origin):
        log("the stored dev server (%@) is not an http URL (%@); using the app's bundle", "\(origin)", text)
        DevelopmentOverlay.shared.showInvalidPairing(text)
        return false
      case .server(let url, let origin):
        log("dev server %@ (from the %@)", url.absoluteString, "\(origin)")
        server = url
      }
    }
    guard let server else { return false }
    switch phase {
    case .notPaired:
      probe(server)
    case .probing, .connecting:
      break  // the probe or download in progress applies the newest fallback and policy when it ends
    case .connected:
      // A later configure keeps the dev server's scripts; only its fallback and policy change.
      break
    case .unreachable:
      runtime.applyConfiguration(bundle: fallback, bootPolicy: bootPolicy, content: .embeddedAfterServerFailure(server))
    }
    return true
  }

  // MARK: Loading

  /// The short check: when the server answers, the loader as before; otherwise the app's bundle at once.
  private func probe(_ server: URL) {
    generation += 1
    let current = generation
    phase = .probing(server)
    let started = DispatchTime.now()
    // The request starts now, off the main thread; only its result waits for the main thread, which boots the runtime.
    let request = DevelopmentProbe.start(server)
    Task { @MainActor in
      let (outcome, milliseconds) = await request.value
      guard current == generation else { return }
      let delivered = Int((DispatchTime.now().uptimeNanoseconds - started.uptimeNanoseconds) / 1_000_000)
      switch outcome {
      case .answered:
        log("dev server %@ answered the probe in %d ms (seen on the main thread after %d ms)", server.absoluteString, milliseconds, delivered)
        load(from: server)
      case .noAnswer(let cause):
        log("dev server %@ did not answer the probe in %d ms (seen on the main thread after %d ms)", server.absoluteString, milliseconds, delivered)
        useFallback(server: server, cause: cause)
      }
    }
  }

  /// Downloads `client.js` and `app.js`, then boots from them; on any failure, the app's bundle with a notice.
  private func load(from server: URL) {
    generation += 1
    let current = generation
    phase = .connecting(server)
    log("paired with %@; downloading client.js and app.js", server.absoluteString)
    Task { @MainActor in
      let result = await Self.download(from: server)
      guard current == generation else { return }
      switch result {
      case .success(let scripts):
        DevLauncher.prepareSession(serverURL: server.absoluteString, fromCache: false)
        phase = .connected(server)
        log("connected to %@; booting from its scripts", server.absoluteString)
        runtime?.applyConfiguration(bundle: .scripts(scripts), bootPolicy: .eager, content: .developmentServer(server))
        markLoadedAfterBoot()
      case .failure(let cause):
        useFallback(server: server, cause: cause)
      }
    }
  }

  private func useFallback(server: URL, cause: String) {
    log("dev server %@ did not answer (%@); using the app's bundle", server.absoluteString, cause)
    phase = .unreachable(server, cause: cause)
    if let fallback {
      runtime?.applyConfiguration(bundle: fallback, bootPolicy: policy, content: .embeddedAfterServerFailure(server))
    }
  }

  /// The notice's Retry: probes and downloads again; a success replaces the app's bundle with the scripts.
  func retry() {
    guard let server, case .unreachable = phase else { return }
    probe(server)
  }

  /// The dev client's "Reload" (`Application.reloadRuntime()`): downloads the server's current scripts into the
  /// files the runtime is configured with, then restarts on the next turn so the restart evaluates the new code.
  func reload() {
    log("the dev client asked to reload the runtime")
    guard case .connected(let server) = phase else {
      runtime?.restartOnNextTurn()
      return
    }
    generation += 1
    let current = generation
    Task { @MainActor in
      let result = await Self.download(from: server)
      guard current == generation else { return }
      switch result {
      case .success:
        DevLauncher.prepareSession(serverURL: server.absoluteString, fromCache: false)
        runtime?.restartOnNextTurn()
        // Queued after the restart, so it runs once the restart did.
        DispatchQueue.main.async { [self] in
          markLoadedAfterBoot()
          DevLauncher.hideLoading()
          log("runtime reloaded with the new scripts: %@", runtime.map { String(describing: $0.state) } ?? "no runtime")
        }
      case .failure(let cause):
        DevLauncher.hideLoading()
        useFallback(server: server, cause: cause)
      }
    }
  }

  /// What the first load does once the runtime is ready: the dev client checks it before applying updates.
  private func markLoadedAfterBoot() {
    if runtime?.state == .ready { DevLauncher.markAppLoaded() }
  }

  private enum Download {
    case success([ScriptFile])
    case failure(String)
  }

  private static func download(from server: URL) async -> Download {
    do {
      let load = try await DevBundleLoader.load(from: server.absoluteString, useSavedBundle: false)
      switch load {
      case .ready(let client, let app, let fromCache):
        guard !fromCache else {
          // Only a saved bundle answered: the server itself did not. The library never saves bundles.
          return .failure("the server did not answer (only a saved bundle was found)")
        }
        let files = try DevelopmentScripts.install(client: client, app: app)
        return .success([
          ScriptFile(file: files.client, sourceURL: server.appendingPathComponent("client.js")),
          ScriptFile(file: files.app, sourceURL: server.appendingPathComponent("app.js")),
        ])
      case .buildError(_, let title, _):
        DevBundleLoader.discard(load)
        return .failure("the dev server could not build the app: \(title)")
      }
    } catch {
      return .failure(DevelopmentProbe.describe(error))
    }
  }

  private func log(_ format: String, _ arguments: CVarArg...) {
    withVaList(arguments) { NSLogv("[brownfield] development: " + format, $0) }
  }
}

/// Fixed local files for the dev server's scripts. The runtime is configured with these paths once; a reload
/// replaces their contents (a new file moved over the old one, so a runtime that still maps the old one keeps it).
/// The client's first line starts with the library's own statement, which tells it which app and device this is.
@MainActor enum DevelopmentScripts {
  static func install(client: URL, app: URL) throws -> (client: URL, app: URL) {
    let directory = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("nitro-ui-brownfield-dev", isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let clientFile = directory.appendingPathComponent("client.js")
    let appFile = directory.appendingPathComponent("app.js")
    let identity = DevelopmentServerSource.identityScript(app: Bundle.main.bundleIdentifier ?? "unknown app", device: device)
    var identified = Data(identity.utf8)
    identified.append(try Data(contentsOf: client))
    try identified.write(to: client, options: .atomic)
    try replace(clientFile, with: client)
    try replace(appFile, with: app)
    return (clientFile, appFile)
  }

  /// The simulator's name, or the device's.
  private static var device: String {
    if let simulator = ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"] { return "\(simulator) (simulator)" }
    return UIDevice.current.name
  }

  private static func replace(_ destination: URL, with source: URL) throws {
    if FileManager.default.fileExists(atPath: destination.path) {
      _ = try FileManager.default.replaceItemAt(destination, withItemAt: source)
    } else {
      try FileManager.default.moveItem(at: source, to: destination)
    }
  }
}

/// The dev client's "Reload" calls `Application.reloadRuntime()`, which needs the app delegate to conform to
/// `RuntimeReloadableAppDelegate`. Nitro UI's own app delegate does; a brownfield host's does not, and it must not
/// have to import the renderer to do it. Every app delegate is a `UIResponder`, so this conformance (development builds
/// only) covers any of them. A delegate that conforms itself keeps its own implementation.
extension UIResponder: @retroactive RuntimeReloadableAppDelegate {
  public nonisolated func reloadRuntime() {
    MainActor.assumeIsolated { DevelopmentLoader.shared.reload() }
  }
}
#endif
