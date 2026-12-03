internal import Foundation

/// The library's only log output. Debug builds log. Release builds are silent unless the app enables it
/// with the user default `BrownfieldLogging`, for example by launching with `-BrownfieldLogging YES`. The stage lines
/// (`[brownfield] stage=...`) go through here too, so collect timings from a Release build with that
/// argument.
enum BrownfieldLog {
  static let isEnabled: Bool = {
    #if DEBUG
    return true
    #else
    return UserDefaults.standard.bool(forKey: "BrownfieldLogging")
    #endif
  }()

  /// Formats like `NSLog` and prints only when enabled; the arguments are not formatted otherwise.
  static func log(_ format: String, _ arguments: CVarArg...) {
    guard isEnabled else { return }
    withVaList(arguments) { NSLogv(format, $0) }
  }
}
