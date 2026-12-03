import Combine
import Foundation
import ViewerArtifact

/// The editable state of one field, built from its `Control` and a JSON value. A section holds child nodes, a list holds
/// one node per item; an optional field can be switched off (`present == false`), which leaves the prop out.
final class FieldNode: ObservableObject, Identifiable {
  let id = UUID()
  /// The JSON key, or `[i]` for a list item.
  let key: String
  let label: String
  let optional: Bool
  let control: Control
  /// Path from the props object, as in validation messages (`address.zip`, `tags[1]`); also the accessibility id.
  let path: String

  @Published var present: Bool
  /// text and number controls (a number is edited as text and parsed on apply)
  @Published var text = ""
  @Published var flag = false
  @Published var choice = ""
  @Published var children: [FieldNode] = []
  @Published var items: [FieldNode] = []

  init(key: String, label: String, optional: Bool, control: Control, path: String, value: SurfaceValue?) {
    self.key = key
    self.label = label
    self.optional = optional
    self.control = control
    self.path = path
    present = !optional || value != nil
    // `SurfaceValue` is ExpressibleByNilLiteral: spell the optional out, or `nil` becomes `.null`.
    let start: SurfaceValue? = optional ? value : (value ?? control.emptyValue)
    load(start)
  }

  convenience init(field: Field, parent: String, value: SurfaceValue?) {
    let path = parent.isEmpty ? field.key : "\(parent).\(field.key)"
    self.init(key: field.key, label: field.label, optional: field.optional, control: field.control, path: path, value: value)
  }

  /// Sets the controls from a JSON value (a preset or the initial props); nil switches an optional field off.
  func load(_ value: SurfaceValue?) {
    if optional { present = value != nil }
    let value = value ?? control.emptyValue
    switch (control, value) {
    case (.text, .string(let string)): text = string
    case (.number, .number(let number)): text = Self.format(number)
    case (.toggle, .bool(let bool)): flag = bool
    case (.picker(_, let options), .string(let string)): choice = options.contains(string) ? string : (options.first ?? "")
    case (.section(_, let fields), .object(let object)):
      children = fields.map { FieldNode(field: $0, parent: path, value: object[$0.key]) }
    case (.section(_, let fields), _):
      children = fields.map { FieldNode(field: $0, parent: path, value: nil) }
    case (.list(let element), .array(let values)):
      items = values.enumerated().map { index, item in itemNode(element, index: index, value: item) }
    default:
      // A value of another type (presets are validated by nuib dev, so only hand-edited data gets here): start empty.
      load(control.emptyValue)
    }
  }

  func addItem() {
    guard case .list(let element) = control else { return }
    items.append(itemNode(element, index: items.count, value: element.emptyValue))
  }

  func removeItem(at index: Int) {
    guard items.indices.contains(index), case .list(let element) = control else { return }
    let values = items.enumerated().filter { $0.offset != index }.map { $0.element.currentValue() }
    items = values.enumerated().map { itemNode(element, index: $0, value: $1) }
  }

  private func itemNode(_ element: Control, index: Int, value: SurfaceValue) -> FieldNode {
    FieldNode(key: "[\(index)]", label: "\(label)[\(index)]", optional: false, control: element, path: "\(path)[\(index)]", value: value)
  }

  /// The JSON value, or nil when an optional field is off. Problems (a number that does not parse) go to `errors`.
  func value(errors: inout [String]) -> SurfaceValue? {
    if optional && !present { return nil }
    switch control {
    case .text: return .string(text)
    case .number:
      let trimmed = text.trimmingCharacters(in: .whitespaces)
      guard let number = Double(trimmed), number.isFinite else {
        errors.append("\(path): \"\(text)\" is not a number")
        return .number(0)
      }
      return .number(number)
    case .toggle: return .bool(flag)
    case .picker: return .string(choice)
    case .section:
      var object: SurfaceProps = [:]
      for child in children {
        if let value = child.value(errors: &errors) { object[child.key] = value }
      }
      return .object(object)
    case .list:
      return .array(items.compactMap { $0.value(errors: &errors) })
    }
  }

  /// The value as it is now, ignoring parse errors (used when list items are renumbered).
  func currentValue() -> SurfaceValue {
    var ignored: [String] = []
    return value(errors: &ignored) ?? control.emptyValue
  }

  static func format(_ number: Double) -> String {
    number == number.rounded() && abs(number) < 1e15 ? String(Int64(number)) : String(number)
  }
}

/// The whole props form of a surface.
final class PropsForm: ObservableObject {
  let fields: [FieldNode]

  init(entry: SurfaceEntry, props: SurfaceProps) {
    fields = entry.fields.map { FieldNode(field: $0, parent: "", value: props[$0.key]) }
  }

  func load(_ props: SurfaceProps) {
    for field in fields { field.load(props[field.key]) }
    objectWillChange.send()
  }

  /// The props, or the problems that stop them from being applied.
  func props() -> Result<SurfaceProps, FormErrors> {
    var errors: [String] = []
    var props: SurfaceProps = [:]
    for field in fields {
      if let value = field.value(errors: &errors) { props[field.key] = value }
    }
    return errors.isEmpty ? .success(props) : .failure(FormErrors(messages: errors))
  }
}

struct FormErrors: Error {
  let messages: [String]
}
