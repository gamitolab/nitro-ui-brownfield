import Foundation
import ViewerArtifact

/// The data document `nuib dev` puts into the app at every run (`viewer.json`, schema `nuib.viewer/1`): the contract as
/// form fields, each surface's initial props and its presets. Written by `src/viewer/index.ts` (`buildViewerData`).
struct ViewerData: Decodable {
  struct Artifact: Decodable {
    let name: String
    let version: String
  }

  struct Problem: Decodable, Hashable {
    let file: String
    let path: String
    let reason: String
  }

  let schema: String
  let artifact: Artifact
  let contractHash: String
  let surfaces: [SurfaceEntry]
  let problems: [Problem]

  static let empty = ViewerData(
    schema: "nuib.viewer/1", artifact: .init(name: "", version: ""), contractHash: "", surfaces: [], problems: [])

  /// Where the data comes from: the `NUIB_VIEWER_DATA` environment variable (test hook, Debug builds only), else
  /// `viewer.json` in the app bundle.
  static func load() -> (data: ViewerData, error: String?) {
    #if DEBUG
    if let json = ProcessInfo.processInfo.environment["NUIB_VIEWER_DATA"] {
      return decode(Data(json.utf8), source: "NUIB_VIEWER_DATA")
    }
    #endif
    guard let url = Bundle.main.url(forResource: "viewer", withExtension: "json"), let bytes = try? Data(contentsOf: url)
    else { return (.empty, "viewer.json is missing from the app: run nuib dev") }
    return decode(bytes, source: "viewer.json")
  }

  private static func decode(_ bytes: Data, source: String) -> (data: ViewerData, error: String?) {
    do {
      let data = try JSONDecoder().decode(ViewerData.self, from: bytes)
      guard data.schema == "nuib.viewer/1" else { return (.empty, "\(source) has schema \(data.schema), expected nuib.viewer/1") }
      return (data, nil)
    } catch {
      return (.empty, "\(source) could not be read: \(error)")
    }
  }
}

struct SurfaceEntry: Decodable, Identifiable {
  var id: String { name }
  let name: String
  let fields: [Field]
  let initialProps: SurfaceProps
  let presets: [Preset]
}

struct Preset: Decodable, Equatable {
  let name: String
  let props: SurfaceProps
  let file: String
}

/// One prop of the form (src/viewer/form.ts `Field`).
struct Field: Decodable {
  let key: String
  let label: String
  let optional: Bool
  let control: Control
}

/// The control of a field, one per admitted type (src/viewer/form.ts `Control`).
indirect enum Control: Decodable {
  case text
  case number
  case toggle
  case picker(type: String, options: [String])
  case section(type: String, fields: [Field])
  case list(element: Control)

  private enum Keys: String, CodingKey { case kind, type, options, fields, element }

  init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: Keys.self)
    switch try container.decode(String.self, forKey: .kind) {
    case "text": self = .text
    case "number": self = .number
    case "toggle": self = .toggle
    case "picker":
      self = .picker(type: try container.decode(String.self, forKey: .type), options: try container.decode([String].self, forKey: .options))
    case "section":
      self = .section(type: try container.decode(String.self, forKey: .type), fields: try container.decode([Field].self, forKey: .fields))
    case "list": self = .list(element: try container.decode(Control.self, forKey: .element))
    case let kind:
      throw DecodingError.dataCorruptedError(forKey: .kind, in: container, debugDescription: "unknown control \(kind)")
    }
  }

  /// The value a new list item or a newly switched-on optional field starts with.
  var emptyValue: SurfaceValue {
    switch self {
    case .text: return .string("")
    case .number: return .number(0)
    case .toggle: return .bool(false)
    case .picker(_, let options): return .string(options.first ?? "")
    case .section(_, let fields):
      var object: SurfaceProps = [:]
      for field in fields where !field.optional { object[field.key] = field.control.emptyValue }
      return .object(object)
    case .list: return .array([])
    }
  }
}

/// JSON text of props, keys sorted, for display and for the descriptor.
func jsonText(_ value: SurfaceValue, pretty: Bool = false) -> String {
  let encoder = JSONEncoder()
  encoder.outputFormatting = pretty ? [.sortedKeys, .prettyPrinted, .withoutEscapingSlashes] : [.sortedKeys, .withoutEscapingSlashes]
  guard let data = try? encoder.encode(value) else { return "{}" }
  return String(decoding: data, as: UTF8.self)
}
