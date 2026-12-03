#if DEBUG
internal import Foundation

// Where a development build finds its dev server. Dependency-free, so it can be tested on its own.

enum DevelopmentServerSource {
  /// Where a server URL came from.
  enum Origin: Equatable {
    /// The launch argument `-NitroBrownfieldDevServer <url>`.
    case argument
    /// The pairing file, written from outside the app (the advanced flow, `nuib link`).
    case pairingFile
    /// The URL `nuib package --variant dev` recorded in the framework's Info.plist.
    case recorded
  }

  enum Resolution: Equatable {
    /// No server: the app's bundle at once.
    case none
    case server(URL, Origin)
    /// Something is stored, but it is not an http(s) URL with a host. The search stops there, with a notice.
    case invalid(String, Origin)
  }

  /// The key `nuib package --variant dev` records the dev server URL under, beside `NitroUIBrownfieldVariant`.
  static let recordedKey = "NitroUIBrownfieldDevServerURL"

  /// The first source that holds a value wins: the launch argument, then the pairing file, then the recorded URL.
  /// An empty value falls through to the next source; `off` means no server, whatever comes after it.
  static func resolve(argument: String?, pairingFile: String?, recorded: String?) -> Resolution {
    let sources: [(String?, Origin)] = [(argument, .argument), (pairingFile, .pairingFile), (recorded, .recorded)]
    for (text, origin) in sources {
      guard let value = text?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty else { continue }
      if value == "off" { return .none }
      guard let url = URL(string: value), url.scheme == "http" || url.scheme == "https", url.host != nil else {
        return .invalid(value, origin)
      }
      return .server(url, origin)
    }
    return .none
  }

  /// The recorded URL, read from `bundle` only when it is a framework: the packaged core. A source build links the core
  /// into the app, whose own Info.plist is not a place the URL is recorded.
  static func recordedURL(in bundle: Bundle) -> String? {
    guard bundle.bundleURL.pathExtension == "framework" else { return nil }
    return bundle.object(forInfoDictionaryKey: recordedKey) as? String
  }

  /// A statement put at the start of the dev client's script, on its first line so the client's line numbers stay: it
  /// tells the client which app and device this is, so the dev server can list it.
  static func identityScript(app: String, device: String) -> String {
    let fields = [("app", app), ("device", device)].map { "\(json($0.0)):\(json($0.1))" }
    return "globalThis.__nitroUIDevIdentity = {\(fields.joined(separator: ","))}; "
  }

  private static func json(_ text: String) -> String {
    let data = try? JSONSerialization.data(withJSONObject: text, options: [.fragmentsAllowed, .withoutEscapingSlashes])
    return data.flatMap { String(data: $0, encoding: .utf8) } ?? "\"\""
  }
}
#endif
