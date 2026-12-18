import Foundation
import HostUI

/// The app's side of the contract `AppServices` (examples/surfaces/src/app.contract.ts). `nuib package` compiled the
/// contract into the binary, so `AppServicesProvider`, `ProvidedValue` and `Contracts` come from `HostUI` too.
final class AppServicesHost: AppServicesProvider {
  static let shared = AppServicesHost()

  /// The value the `Counter` block shows; the embedded block's screen sets it.
  let messages = ProvidedValue<Double>(0)
  private var checkIns = 0

  /// A sync call: React waits for it while it renders the `Profile` surface.
  func greeting(name: String) -> String { "Hello \(name), from the native app" }

  /// A Promise call: React's "Check in" button.
  func checkIn() async throws -> String {
    checkIns += 1
    return "checked in \(checkIns) time\(checkIns == 1 ? "" : "s")"
  }

  /// Provides the contract once, at launch. A host provider belongs to no screen and survives runtime restarts.
  static func provide() {
    do {
      try Contracts.provide(AppServices.self, shared)
    } catch {
      NSLog("[host] could not provide AppServices: %@", String(describing: error))
    }
  }
}
