public import Foundation

// MARK: Props values

/// A JSON value allowed in surface props: null, booleans, finite numbers, strings, arrays and objects of the same.
@frozen public enum SurfaceValue: Sendable, Equatable, Codable,
  ExpressibleByNilLiteral, ExpressibleByBooleanLiteral, ExpressibleByIntegerLiteral,
  ExpressibleByFloatLiteral, ExpressibleByStringLiteral,
  ExpressibleByArrayLiteral, ExpressibleByDictionaryLiteral
{
  case null
  case bool(Bool)
  case number(Double)
  case string(String)
  case array([SurfaceValue])
  case object([String: SurfaceValue])

  public init(nilLiteral: ()) { self = .null }
  public init(booleanLiteral value: Bool) { self = .bool(value) }
  public init(integerLiteral value: Int) { self = .number(Double(value)) }
  public init(floatLiteral value: Double) { self = .number(value) }
  public init(stringLiteral value: String) { self = .string(value) }
  public init(arrayLiteral elements: SurfaceValue...) { self = .array(elements) }
  public init(dictionaryLiteral elements: (String, SurfaceValue)...) {
    self = .object(Dictionary(elements, uniquingKeysWith: { _, last in last }))
  }

  public init(from decoder: any Decoder) throws {
    let container = try decoder.singleValueContainer()
    if container.decodeNil() {
      self = .null
    } else if let value = try? container.decode(Bool.self) {
      self = .bool(value)
    } else if let value = try? container.decode(Double.self) {
      self = .number(value)
    } else if let value = try? container.decode(String.self) {
      self = .string(value)
    } else if let value = try? container.decode([SurfaceValue].self) {
      self = .array(value)
    } else {
      self = .object(try container.decode([String: SurfaceValue].self))
    }
  }

  public func encode(to encoder: any Encoder) throws {
    var container = encoder.singleValueContainer()
    switch self {
    case .null: try container.encodeNil()
    case .bool(let value): try container.encode(value)
    case .number(let value): try container.encode(value)
    case .string(let value): try container.encode(value)
    case .array(let value): try container.encode(value)
    case .object(let value): try container.encode(value)
    }
  }

  static func from(foundation value: Any) throws -> SurfaceValue {
    switch value {
    case is NSNull: return .null
    case let number as NSNumber:
      // JSONSerialization returns booleans as NSNumber backed by CFBoolean.
      if CFGetTypeID(number) == CFBooleanGetTypeID() { return .bool(number.boolValue) }
      return .number(number.doubleValue)
    case let string as String: return .string(string)
    case let array as [Any]: return .array(try array.map(SurfaceValue.from(foundation:)))
    case let object as [String: Any]: return .object(try object.mapValues(SurfaceValue.from(foundation:)))
    default: throw SurfaceDescriptorError.invalidProps(reason: "unsupported JSON value \(type(of: value))")
    }
  }
}

public typealias SurfaceProps = [String: SurfaceValue]

// MARK: Errors

/// A programmer error in a descriptor. Never changes the state of a surface.
public enum SurfaceDescriptorError: Error, Equatable {
  case invalidName(String)
  case invalidId(String)
  case invalidProps(reason: String)
  case propsTooLarge(bytes: Int)
  case unsupportedVersion(Int)
}

// MARK: Descriptor

/// What a host needs to build or rebuild a surface: a stable id, the registered name and JSON props.
public struct SurfaceDescriptor: Sendable, Equatable, Codable {
  /// Maximum size of the compact UTF-8 JSON encoding of `props`.
  public static let maxPropsBytes = 16_384

  public let id: String
  public let name: String
  public internal(set) var props: SurfaceProps

  /// Creates a descriptor with a new id.
  public init(name: String, props: SurfaceProps = [:]) throws {
    try self.init(id: UUID().uuidString.lowercased(), name: name, props: props)
  }

  /// Restores a descriptor with a known id.
  public init(id: String, name: String, props: SurfaceProps) throws {
    guard Self.isValidId(id) else { throw SurfaceDescriptorError.invalidId(id) }
    guard Self.isValidName(name) else { throw SurfaceDescriptorError.invalidName(name) }
    _ = try Self.encodeProps(props)
    self.id = id
    self.name = name
    self.props = props
  }

  private enum CodingKeys: String, CodingKey { case v, id, name, props }

  public init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    let version = try container.decode(Int.self, forKey: .v)
    guard version == 1 else { throw SurfaceDescriptorError.unsupportedVersion(version) }
    try self.init(
      id: try container.decode(String.self, forKey: .id),
      name: try container.decode(String.self, forKey: .name),
      props: try container.decodeIfPresent(SurfaceProps.self, forKey: .props) ?? [:])
  }

  public func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    try container.encode(1, forKey: .v)
    try container.encode(id, forKey: .id)
    try container.encode(name, forKey: .name)
    try container.encode(props, forKey: .props)
  }

  /// Canonical compact JSON, keys sorted: `{"id":...,"name":...,"props":{...},"v":1}`. Written by the same serializer
  /// that sizes props, in the form JavaScript's `JSON.stringify` writes.
  public func encoded() -> Data {
    let object: SurfaceValue = ["v": 1, "id": .string(id), "name": .string(name), "props": .object(props)]
    return Data(PropsJSON.encode(object).utf8)
  }

  public static func decode(_ data: Data) throws -> SurfaceDescriptor {
    let any: Any
    do {
      any = try JSONSerialization.jsonObject(with: data)
    } catch {
      throw SurfaceDescriptorError.invalidProps(reason: "descriptor is not JSON: \(error.localizedDescription)")
    }
    guard let object = any as? [String: Any] else {
      throw SurfaceDescriptorError.invalidProps(reason: "descriptor is not a JSON object")
    }
    guard let version = object["v"] as? Int else { throw SurfaceDescriptorError.unsupportedVersion(-1) }
    guard version == 1 else { throw SurfaceDescriptorError.unsupportedVersion(version) }
    guard let id = object["id"] as? String else { throw SurfaceDescriptorError.invalidId("") }
    guard let name = object["name"] as? String else { throw SurfaceDescriptorError.invalidName("") }
    let props = object["props"] ?? [String: Any]()
    guard case .object(let values) = try SurfaceValue.from(foundation: props) else {
      throw SurfaceDescriptorError.invalidProps(reason: "props must be an object")
    }
    return try SurfaceDescriptor(id: id, name: name, props: values)
  }

  /// Compact JSON of `props`, the string sent to JavaScript.
  var propsJson: String {
    (try? Self.encodeProps(props)) ?? "{}"
  }

  /// Validates props and returns their compact JSON, the string sent to JavaScript. The limit is
  /// counted over exactly these UTF-8 bytes, which are the bytes `JSON.stringify` writes for the same props.
  static func encodeProps(_ props: SurfaceProps) throws -> String {
    try validate(.object(props), path: "props")
    let json = PropsJSON.encode(.object(props))
    let bytes = json.utf8.count
    guard bytes <= maxPropsBytes else { throw SurfaceDescriptorError.propsTooLarge(bytes: bytes) }
    return json
  }

  private static func validate(_ value: SurfaceValue, path: String) throws {
    switch value {
    case .number(let number) where !number.isFinite:
      throw SurfaceDescriptorError.invalidProps(reason: "\(path) is not a finite number")
    case .array(let values):
      for (index, item) in values.enumerated() { try validate(item, path: "\(path)[\(index)]") }
    case .object(let values):
      for (key, item) in values { try validate(item, path: "\(path).\(key)") }
    default:
      break
    }
  }

  static func isValidName(_ name: String) -> Bool {
    name.range(of: "^[A-Za-z][A-Za-z0-9_.-]{0,63}$", options: .regularExpression) != nil
  }

  static func isValidId(_ id: String) -> Bool {
    id.range(
      of: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", options: .regularExpression)
      != nil
  }
}
