import Foundation
import NitroBrownfieldContract

/// The name of a failure, as the scenarios compare it: the case of `ContractError.Reason`, or `other`.
nonisolated func reasonName(_ error: any Error) -> String {
  guard let error = error as? ContractError else { return "other(\(error))" }
  let text = String(describing: error.reason)
  return String(text.prefix { $0 != "(" })
}

/// `value:<v>` or `error:<reason>`: one string per call, so a scenario can compare outcomes of any type.
func attempt<T>(_ body: () throws -> T) -> String {
  do {
    return "value:\(try body())"
  } catch {
    return "error:\(reasonName(error))"
  }
}

func attemptAsync<T>(_ body: () async throws -> T) async -> String {
  do {
    return "value:\(try await body())"
  } catch {
    return "error:\(reasonName(error))"
  }
}

/// The full text of an error, for the log (a `ContractError` carries its cause and, for a mismatch, both hashes).
nonisolated func describe(_ error: any Error) -> String {
  if let error = error as? ContractError { return "\(error.reason) \(error.message)" }
  return String(describing: error)
}

/// Whether the caller runs on the main thread (`Thread.isMainThread` is unavailable in async code).
nonisolated func onMainThread() -> Bool { Thread.isMainThread }

/// A synchronous call made from a background thread, as a Swift 5 or Objective-C caller could make it.
///
/// Swift 6 code cannot write this: the generated consumers are `@MainActor`, so the compiler refuses the call off the
/// main actor. The library still checks the thread at run time; this cast skips the compile-time check to reach it.
nonisolated struct OffMainCall: @unchecked Sendable {
  let call: () throws -> String

  init(_ call: @escaping @MainActor () throws -> String) {
    self.call = unsafeBitCast(call, to: (() throws -> String).self)
  }

  func runOnBackgroundThread() async -> String {
    await withCheckedContinuation { continuation in
      DispatchQueue.global(qos: .userInitiated).async {
        let result: String
        do {
          result = "value:\(try call()) mainThread=\(Thread.isMainThread)"
        } catch {
          result = "error:\(reasonName(error)) mainThread=\(Thread.isMainThread)"
        }
        continuation.resume(returning: result)
      }
    }
  }
}
