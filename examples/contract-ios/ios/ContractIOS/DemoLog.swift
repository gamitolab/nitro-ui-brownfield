import Foundation

/// The one log of the app: every line goes to the device log under `[contract-demo]` and to the home screen.
/// A result line is `<scenario> PASS|FAIL|SKIP <detail>`; `STEP` lines are progress. React's lines arrive through the
/// `Journal` contract and are logged the same way.
enum DemoLog {
  static let prefix = "[contract-demo]"
  private(set) static var lines: [String] = []
  static var onLine: ((String) -> Void)?

  static func line(_ text: String) {
    NSLog("%@ %@", prefix, text)
    lines.append(text)
    onLine?(text)
  }

  /// Waits until a line starting with `start` is logged after line number `after`; returns it, or nil on timeout.
  static func waitFor(_ start: String, after: Int, timeout: Double = 5) async -> String? {
    let deadline = Date().addingTimeInterval(timeout)
    while Date() < deadline {
      if let found = lines.dropFirst(after).first(where: { $0.hasPrefix(start) }) { return found }
      try? await Task.sleep(nanoseconds: 100_000_000)
    }
    return nil
  }
}

/// The checks of one scenario; `finish()` writes its single result line.
struct Verdict {
  let id: String
  private(set) var ok = true
  private(set) var notes: [String] = []
  /// Checks that were not run; the result line names them, so a PASS never claims them (B8 X1).
  private(set) var skipped: [String] = []

  init(_ id: String) {
    self.id = id
    DemoLog.line("\(id) STEP start")
  }

  mutating func check(_ condition: Bool, _ note: String) {
    ok = ok && condition
    notes.append(condition ? note : "MISSED \(note)")
  }

  mutating func skip(_ name: String, _ note: String) {
    skipped.append(name)
    notes.append(note)
  }

  func finish() {
    let skips = skipped.isEmpty ? "" : "with \(skipped.count) skipped (\(skipped.joined(separator: ", "))): "
    DemoLog.line("\(id) \(ok ? "PASS" : "FAIL") \(skips)\(notes.joined(separator: "; "))")
  }
}
