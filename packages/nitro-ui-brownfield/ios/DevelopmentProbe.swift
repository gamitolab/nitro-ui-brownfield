#if DEBUG
internal import Foundation

/// The short check before the dev server loader: one HTTP request with one bound for all of it. The loader
/// itself waits up to 8 s for `client.js` and 60 s for `app.js`, which an app without a server must never wait.
enum DevelopmentProbe {
  /// The whole probe: connection, request and answer.
  static let bound: TimeInterval = 2

  enum Outcome: Equatable, Sendable {
    /// The server answered, with any HTTP status.
    case answered
    case noAnswer(String)
  }

  /// Starts the probe at once, off the main actor, and returns the task to await its outcome. The request does not
  /// wait for the main thread: a task created on the main actor would start only once the launch work running there
  /// ends, and only its result needs the main thread.
  static func start(_ server: URL, bound: TimeInterval = bound) -> Task<(outcome: Outcome, milliseconds: Int), Never> {
    Task.detached { await timedRun(server, bound: bound) }
  }

  /// The outcome, and how long the probe itself took (measured off the main thread, so a busy launch does not count).
  static func timedRun(_ server: URL, bound: TimeInterval = bound) async -> (outcome: Outcome, milliseconds: Int) {
    let started = DispatchTime.now()
    let outcome = await run(server, bound: bound)
    return (outcome, Int((DispatchTime.now().uptimeNanoseconds - started.uptimeNanoseconds) / 1_000_000))
  }

  static func run(_ server: URL, bound: TimeInterval = bound) async -> Outcome {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = bound
    configuration.timeoutIntervalForResource = bound
    configuration.waitsForConnectivity = false
    let session = URLSession(configuration: configuration)
    defer { session.invalidateAndCancel() }
    var request = URLRequest(url: server, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: bound)
    request.httpMethod = "HEAD"
    let milliseconds = Int((bound * 1000).rounded())
    // URLSession's timeouts are not one deadline for the whole exchange, so a timer races the request.
    return await withTaskGroup(of: Outcome.self) { group in
      group.addTask {
        do {
          let (_, response) = try await session.data(for: request)
          return response is HTTPURLResponse ? .answered : .noAnswer("the answer was not HTTP")
        } catch let error as URLError where error.code == .timedOut || error.code == .cancelled {
          return .noAnswer("no answer within \(milliseconds) ms")
        } catch {
          return .noAnswer(describe(error))
        }
      }
      group.addTask {
        try? await Task.sleep(nanoseconds: UInt64(bound * 1_000_000_000))
        return .noAnswer("no answer within \(milliseconds) ms")
      }
      let first = await group.next() ?? .noAnswer("no answer within \(milliseconds) ms")
      group.cancelAll()
      session.invalidateAndCancel()
      return first
    }
  }

  /// The cause a notice shows for a failed request.
  static func describe(_ error: any Error) -> String {
    if let error = error as? URLError {
      switch error.code {
      case .badServerResponse: return "the server answered with an error status"
      case .badURL: return "not an http URL"
      default: return error.localizedDescription
      }
    }
    return error.localizedDescription
  }
}
#endif
