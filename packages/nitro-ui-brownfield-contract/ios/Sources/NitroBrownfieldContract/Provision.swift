/// The handle of one provided line: withdraw it, or turn it off and on.
@MainActor
public final class Provision: Sendable {
  private weak var runtime: ContractRuntime?
  let lineId: UInt64
  /// The contract the line provides (for errors raised off the main thread).
  nonisolated let contract: String

  init(runtime: ContractRuntime, lineId: UInt64, contract: String) {
    self.runtime = runtime
    self.lineId = lineId
    self.contract = contract
  }

  /// A disabled line answers no rule; enabling it again restores it.
  public func setEnabled(_ enabled: Bool) {
    runtime?.setEnabled(lineId: lineId, enabled)
  }

  /// Removes the line. Calling it again does nothing.
  public func withdraw() {
    runtime?.withdraw(lineId: lineId)
  }
}
