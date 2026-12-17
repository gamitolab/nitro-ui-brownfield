import Foundation
import NitroBrownfield
import NitroBrownfieldContract

// What the host provides, in plain Swift. The protocols are generated from src/contracts/*.contract.ts.

final class ShopHost: ShopProvider {
  let name: String
  let session: ProvidedValue<Session>

  init(name: String, session: Session) {
    self.name = name
    self.session = ProvidedValue(session)
  }

  func translate(key: String) -> String {
    key == "cart.title" ? (name == "main" ? "Cart" : "Basket") : key
  }

  func quote(order: Order) -> Quote {
    Quote(subtotal: order.total, tax: order.total * 0.25, total: order.total * 1.25)
  }

  func getAccessToken() async throws -> String { "token-1" }

  func checkout(order: Order) async throws -> Outcome {
    Outcome(status: .paid, reference: "R-\(order.id)")
  }

  func trackEvent(event: AnalyticsEvent) {
    DemoLog.line("trackEvent STEP host received \(event.name)=\(event.value)")
  }

  /// A sync member of a Swift provider cannot throw (the generated protocol has no `throws`); React reads this
  /// answer as SKIP.
  func failNow(reason: String) -> String { "cannot-throw" }

  func failLater(reason: String) async throws -> String {
    throw HostFailure(message: "host rejected on purpose (\(reason))")
  }
}

struct HostFailure: Error, CustomStringConvertible {
  let message: String
  var description: String { message }
}

final class JournalHost: JournalProvider {
  /// When set, the next line that contains `match` makes this provider restart the runtime from inside the JavaScript
  /// call that wrote it (scenarios `restart-in-provider` and `restart-in-frame`). One shot.
  var restartOn: (match: String, scenario: String)?

  func write(line: String) {
    DemoLog.line(line)
    guard let trigger = restartOn, line.contains(trigger.match) else { return }
    restartOn = nil
    restartInsideJavaScript(trigger.scenario, from: "the host provider Journal.write")
  }
}

/// Calls `BrownfieldRuntime.restart()` from host code that JavaScript called, and logs whether the runtime was replaced
/// before `restart()` returned (then it was destroyed under the JavaScript call) or later.
@MainActor
func restartInsideJavaScript(_ scenario: String, from place: String) {
  let before = BrownfieldRuntime.shared.generation
  DemoLog.line("\(scenario) STEP inside a JavaScript call (\(place)): restart() at generation \(before)")
  BrownfieldRuntime.shared.restart()
  let after = BrownfieldRuntime.shared.generation
  DemoLog.line("\(scenario) STEP restart() returned at generation \(after): replaced inside the call: \(after != before)")
}

final class TickerHost: TickerProvider {
  let count = ProvidedValue<Double>(0)
}

final class VersionedHost: VersionedProvider {
  func ping() -> String { "pong" }
}

/// The host's providers, registered once at launch. They survive a restart of the JavaScript runtime.
enum HostContracts {
  static let shop = ShopHost(name: "main", session: Session(userId: "guest", signedIn: false))
  static let altShop = ShopHost(name: "alt", session: Session(userId: "member-7", signedIn: true))
  static let ticker = TickerHost()
  static let journal = JournalHost()
  static var shopProvision: Provision?

  static func provideAll() {
    do {
      shopProvision = try Contracts.provide(Shop.self, shop)
      try Contracts.provide(Journal.self, journal)
      try Contracts.provide(Ticker.self, ticker)
      try Contracts.provide(Versioned.self, VersionedHost())
      DemoLog.line("startup STEP host providers registered")
    } catch {
      DemoLog.line("startup FAIL host providers: \(describe(error))")
    }
  }
}
