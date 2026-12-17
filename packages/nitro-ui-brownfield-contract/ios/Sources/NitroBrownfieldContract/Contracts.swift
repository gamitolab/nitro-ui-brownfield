/// The app-facing entry point: provide a contract from the host, consume one from whoever provides it.
@MainActor
public enum Contracts {
  /// Provides `contract` with `provider` until the returned handle withdraws it. A later call for the same contract
  /// replaces this one. Throws `ContractError` (`.runtimeGone`) only before the library is bound to the app.
  @discardableResult
  public static func provide<C: Contract>(_ contract: C.Type, _ provider: C.Provider) throws -> Provision {
    let runtime = try ContractRuntime.require(C.name, member: nil)
    let line = runtime.addHostLine(contract: C.name, provider: provider)
    return Provision(runtime: runtime, lineId: line.id, contract: C.name)
  }

  /// A consumer of `contract`. Each call goes to whoever provides it when the call is made.
  public static func consume<C: Contract>(_ contract: C.Type) -> C.Consumer {
    C.consumer(.anyProvider)
  }
}
