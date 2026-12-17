import Foundation

/// What the generated Nitro adapters (core module) call. `package`: not part of the app-facing API.
@MainActor
package enum ContractCore {
  /// JS consumes `C` (static `consume<C>(hash)`): the bundle's hash must equal the binary's.
  package static func checkConsume<C: Contract>(_ contract: C.Type, bundleHash: String) throws {
    _ = try ContractRuntime.require(C.name, member: nil)
    guard bundleHash == C.hash else {
      throw ContractError(contract: C.name, member: nil, reason: .contractMismatch(bundleHash: bundleHash, binaryHash: C.hash))
    }
  }

  /// JS provides `C` (static `provide<C>(hash, …)`): adds a React line in the current runtime generation. On a hash
  /// mismatch it stores a refused line, so later consumes fail with `.contractMismatch`, and throws.
  package static func provideFromJS<C: Contract>(
    _ contract: C.Type, bundleHash: String, functions: C.Functions, scope: String?, enabled: Bool
  ) throws -> Provision {
    let runtime = try ContractRuntime.require(C.name, member: nil)
    guard bundleHash == C.hash else {
      _ = runtime.addReactLine(
        contract: C.name, functions: functions, scope: scope, enabled: enabled,
        state: .refused(bundleHash: bundleHash, binaryHash: C.hash)
      )
      throw ContractError(contract: C.name, member: nil, reason: .contractMismatch(bundleHash: bundleHash, binaryHash: C.hash))
    }
    let line = runtime.addReactLine(contract: C.name, functions: functions, scope: scope, enabled: enabled, state: .provided)
    return Provision(runtime: runtime, lineId: line.id, contract: C.name)
  }

  /// A JS throw or rejection reaching native: the marked payload when the message carries one, otherwise
  /// `.providerFailed(message:)` with the whole text.
  package nonisolated static func providerFailed<C: Contract>(_ contract: C.Type, member: String, _ error: any Error) -> any Error {
    normalize(error, C.self, member: member)
  }

  /// A value provided from JavaScript: `read` is the getter (sync, main thread), `subscribe` registers the one
  /// listener and returns its remover.
  package nonisolated static func jsValue<C: Contract, T: Sendable>(
    _ contract: C.Type, member: String,
    read: @escaping () throws -> T,
    subscribe: @escaping (@escaping (T) -> Void) throws -> () -> Void
  ) -> JSValueSource<T> {
    JSValueSource(read: read, subscribe: subscribe)
  }

  /// A host provider's own error as a `ContractError`: `.providerFailed` with its whole text. Never parsed for the wire
  /// marker, which only errors that crossed from JavaScript carry. A `ContractError` passes through unchanged.
  nonisolated static func hostFailed<C: Contract>(_ error: any Error, _ contract: C.Type, member: String) -> ContractError {
    if let error = error as? ContractError { return error }
    return ContractError(contract: C.name, member: member, reason: .providerFailed(message: String(describing: error)))
  }

  /// The generated adapters' entry check: JavaScript reaching an adapter off the main thread gets
  /// `.wrongThread` instead of a trap in `MainActor.assumeIsolated`.
  package nonisolated static func requireMain<C: Contract>(_ contract: C.Type, member: String?) throws {
    guard Thread.isMainThread else { throw ContractError(contract: C.name, member: member, reason: .wrongThread) }
  }

  /// The same check for a registration handle, named after the contract it provides.
  package nonisolated static func requireMain(_ provision: Provision, member: String) throws {
    guard Thread.isMainThread else { throw ContractError(contract: provision.contract, member: member, reason: .wrongThread) }
  }

  /// An error that crossed from JavaScript as a `ContractError`. A `ContractError` passes through unchanged.
  nonisolated static func normalize<C: Contract>(_ error: any Error, _ contract: C.Type, member: String) -> ContractError {
    if let error = error as? ContractError { return error }
    // Nitro's `RuntimeError` describes itself with its message (nitro-core `RuntimeError.swift`).
    let text = String(describing: error)
    return Wire.parse(text, contract: C.name, member: member)
      ?? ContractError(contract: C.name, member: member, reason: .providerFailed(message: text))
  }
}
