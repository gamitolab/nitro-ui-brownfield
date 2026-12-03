import SwiftUI
import ViewerArtifact

/// One field of the generated form. Optional: a switch that sets the prop or leaves it out, then the control. Text and
/// number: a text field. Boolean: a switch. Literal union: a segmented picker (a menu when it has more than four
/// members). Nested object: an indented section. Array: the items, each removable, and "Add".
/// Accessibility ids use the field's path: `field.<path>`, `present.<path>`, `add.<path>`, `remove.<path>`.
struct FieldView: View {
  @ObservedObject var node: FieldNode

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if node.optional {
        Toggle(isOn: $node.present) {
          Text(node.label).font(.subheadline.weight(.semibold)) + Text("  optional").font(.caption).foregroundColor(.secondary)
        }
        .accessibilityIdentifier("present.\(node.path)")
      } else if !isBareItem {
        Text(node.label).font(.subheadline.weight(.semibold))
      }
      if node.present { control }
    }
  }

  /// A list item of a simple type shows its control only; its label is the list's.
  private var isBareItem: Bool {
    switch node.control {
    case .section, .list: return false
    default: return node.key.hasPrefix("[")
    }
  }

  @ViewBuilder private var control: some View {
    switch node.control {
    case .text:
      TextField(node.label, text: $node.text)
        .textFieldStyle(.roundedBorder)
        .autocorrectionDisabled()
        .textInputAutocapitalization(.never)
        .accessibilityIdentifier("field.\(node.path)")
    case .number:
      TextField("number", text: $node.text)
        .textFieldStyle(.roundedBorder)
        .keyboardType(.numbersAndPunctuation)
        .accessibilityIdentifier("field.\(node.path)")
    case .toggle:
      Toggle(node.flag ? "true" : "false", isOn: $node.flag)
        .accessibilityIdentifier("field.\(node.path)")
    case .picker(_, let options):
      if options.count <= 4 {
        Picker(node.label, selection: $node.choice) {
          ForEach(options, id: \.self) { Text($0).tag($0) }
        }
        .pickerStyle(.segmented)
        .accessibilityIdentifier("field.\(node.path)")
      } else {
        Picker(node.label, selection: $node.choice) {
          ForEach(options, id: \.self) { Text($0).tag($0) }
        }
        .pickerStyle(.menu)
        .accessibilityIdentifier("field.\(node.path)")
      }
    case .section(let type, _):
      VStack(alignment: .leading, spacing: 8) {
        Text(type).font(.caption).foregroundColor(.secondary)
        ForEach(node.children) { FieldView(node: $0) }
      }
      .padding(.leading, 12)
      .overlay(Rectangle().frame(width: 2).foregroundColor(.secondary.opacity(0.3)), alignment: .leading)
    case .list:
      VStack(alignment: .leading, spacing: 8) {
        ForEach(Array(node.items.enumerated()), id: \.element.id) { index, item in
          HStack(alignment: .top) {
            FieldView(node: item)
            Button(role: .destructive) {
              node.removeItem(at: index)
            } label: {
              Image(systemName: "minus.circle")
            }
            .buttonStyle(.borderless)
            .accessibilityIdentifier("remove.\(item.path)")
          }
        }
        Button("Add \(node.label) item") { node.addItem() }
          .buttonStyle(.borderless)
          .accessibilityIdentifier("add.\(node.path)")
      }
      .padding(.leading, 12)
    }
  }
}
