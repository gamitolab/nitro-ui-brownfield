internal import Foundation

/// Runs the library's transitions and defers the app's commands that arrive while one is in progress.
///
/// State and report callbacks (`SurfaceHostDelegate`, `BrownfieldRuntimeObserver`) are delivered synchronously, in
/// order, from inside the transition that caused them. A command the app issues from such a callback (`retry`,
/// `close`, `updateProps` or opening a host; `restart` or `configure` on the runtime) does not run inside that
/// transition: it is queued and runs on the next main run-loop turn, in call order. Commands queued while earlier
/// ones wait also queue, so call order holds. A command that a deferred command's own callbacks issue runs one turn
/// later again, so a `retry()` from `didChange(.failed)` retries once per turn with a flat stack.
@MainActor
enum Commands {
  private static var depth = 0
  private static var queue: [() -> Void] = []
  private static var drainScheduled = false

  /// True while a library transition (or a command) runs on the main thread.
  static var inTransition: Bool { depth > 0 }

  /// True when `run` would run a command now rather than queue it.
  static var runsNow: Bool { depth == 0 && queue.isEmpty }

  /// Runs `body` as a library transition: commands issued while it runs are deferred.
  static func transition<T>(_ body: () throws -> T) rethrows -> T {
    depth += 1
    defer { depth -= 1 }
    return try body()
  }

  /// Runs an app command now, or queues it for the next main run-loop turn when a transition is in progress or
  /// earlier commands are still queued.
  static func run(_ command: @escaping () -> Void) {
    if depth == 0 && queue.isEmpty {
      transition(command)
    } else {
      enqueue(command)
    }
  }

  /// Queues `command` for the next main run-loop turn, whatever runs now.
  static func enqueue(_ command: @escaping () -> Void) {
    queue.append(command)
    guard !drainScheduled else { return }
    drainScheduled = true
    DispatchQueue.main.async { MainActor.assumeIsolated { drain() } }
  }

  /// Runs the commands queued before this turn; commands they issue wait for the next one.
  private static func drain() {
    drainScheduled = false
    let batch = queue
    queue = []
    for command in batch { transition(command) }
  }
}
