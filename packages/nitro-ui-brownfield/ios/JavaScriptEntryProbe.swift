internal import Foundation
internal import NitroUIRuntime

/// Tells whether the caller runs inside a JavaScript entry of a runtime, without any Nitro UI change.
///
/// Read in Nitro UI 0.6.1 (`NitroUIDispatcher.cpp`, `JSRuntime.cpp`, NitroModules `Callback.hpp`): every way native code
/// runs JavaScript on iOS (evaluation, `Callback.callSync`, the dispatcher's tasks) goes through the dispatcher's
/// `withJSEntry`, which counts entries; when the outermost entry ends (the count goes from 1 to 0) the dispatcher drains
/// the runtime's microtasks, and nothing else drains them. Destroying the runtime asserts that count is zero (in a debug
/// build of Nitro UI).
///
/// The probe evaluates a script that queues a microtask, then a second script that reads whether it ran. If the first
/// evaluation was the outermost entry, its end drained the queue and the microtask ran: no JavaScript is on the stack.
/// If the caller is inside an entry, the first evaluation was nested, nothing drained, and the microtask is still
/// queued (it runs, harmlessly, when the outer entry ends). The answer follows the very count the destroy asserts on.
/// When the probe cannot run (a script fails, the files cannot be written) it answers "inside": the caller then waits
/// one main run-loop turn, which is always safe.
@MainActor
enum JavaScriptEntryProbe {
  private static let arm = """
    (function (g) {
      var probe = { drained: false };
      g.__nitroUIBrownfieldEntryProbe = probe;
      Promise.resolve().then(function () { probe.drained = true; });
      return "armed";
    })(globalThis)
    """
  private static let read = """
    (function (g) {
      var probe = g.__nitroUIBrownfieldEntryProbe;
      delete g.__nitroUIBrownfieldEntryProbe;
      return probe !== undefined && probe.drained === true ? "outside" : "inside";
    })(globalThis)
    """

  /// The two scripts on disk, written once per process (the runtime evaluates files only).
  private static let scripts: (arm: URL, read: URL)? = {
    let directory = FileManager.default.temporaryDirectory
      .appendingPathComponent("nitro-ui-brownfield-entry-probe-\(ProcessInfo.processInfo.processIdentifier)")
    let armURL = directory.appendingPathComponent("arm.js")
    let readURL = directory.appendingPathComponent("read.js")
    do {
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      try Data(arm.utf8).write(to: armURL, options: .atomic)
      try Data(read.utf8).write(to: readURL, options: .atomic)
      return (armURL, readURL)
    } catch {
      return nil
    }
  }()

  static func isInsideEntry(of runtime: JSRuntime) -> Bool {
    guard let scripts else { return true }
    do {
      _ = try runtime.runJavaScript(fromFileURL: scripts.arm, sourceURL: scripts.arm)
      return try runtime.runJavaScript(fromFileURL: scripts.read, sourceURL: scripts.read) != "outside"
    } catch {
      return true
    }
  }
}
