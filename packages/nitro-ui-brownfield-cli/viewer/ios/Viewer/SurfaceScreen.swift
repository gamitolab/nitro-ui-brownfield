import SwiftUI
import ViewerArtifact

/// The test frames: the same surface as a screen, as a block with adjustable width and height, and as a list cell.
enum TestFrame: String, CaseIterable, Identifiable {
  case screen, block, cell
  var id: String { rawValue }
  var title: String {
    switch self {
    case .screen: return "Screen"
    case .block: return "Block"
    case .cell: return "List cell"
    }
  }
}

/// One surface: its frame, the presets, the props form and Apply.
struct SurfaceScreen: View {
  let entry: SurfaceEntry
  @StateObject private var session: SurfaceSession
  @StateObject private var form: PropsForm
  @State private var frame: TestFrame = .block
  @State private var width: Double = 320
  @State private var height: Double = 180
  @State private var rows = 4
  @State private var showScreen = false
  @State private var formErrors: [String] = []
  @State private var preset: String?

  init(entry: SurfaceEntry) {
    self.entry = entry
    _session = StateObject(wrappedValue: SurfaceSession(name: entry.name, props: entry.initialProps))
    _form = StateObject(wrappedValue: PropsForm(entry: entry, props: entry.initialProps))
  }

  var body: some View {
    // A scroll view of sections rather than a Form, so the list-cell frame can hold a real native List.
    ScrollView {
      VStack(alignment: .leading, spacing: 20) {
        card("Frame") {
          Picker("Frame", selection: $frame) {
            ForEach(TestFrame.allCases) { Text($0.title).tag($0) }
          }
          .pickerStyle(.segmented)
          .accessibilityIdentifier("viewer.frame")
          .onChange(of: frame) { newFrame in session.closeHosts(except: newFrame.rawValue) }
          frameView
        }

        if !entry.presets.isEmpty {
          card("Presets") {
            ForEach(entry.presets, id: \.name) { item in
              Button {
                form.load(item.props)
                preset = item.name
                apply()
              } label: {
                HStack {
                  Text(item.name)
                  Spacer()
                  if preset == item.name { Image(systemName: "checkmark") }
                }
              }
              .accessibilityIdentifier("preset.\(item.name)")
            }
          }
        }

        card("Props") {
          if form.fields.isEmpty { Text("No props") }
          ForEach(form.fields) { FieldView(node: $0) }
          Button("Apply", action: apply).buttonStyle(.borderedProminent).accessibilityIdentifier("viewer.apply")
          ForEach(formErrors, id: \.self) { Text($0).foregroundColor(.red).font(.caption) }
          if let error = session.error { Text(error).foregroundColor(.red).font(.caption).accessibilityIdentifier("viewer.error") }
        }

        card("Applied props") {
          Text(jsonText(.object(session.applied)))
            .font(.system(.caption, design: .monospaced))
            .accessibilityIdentifier("viewer.props.json")
        }
      }
      .padding()
      .padding(.bottom, 56)
    }
    .accessibilityIdentifier("viewer.scroll")
    .scrollDismissesKeyboard(.interactively)
    .navigationTitle(entry.name)
    .navigationBarTitleDisplayMode(.inline)
    .fullScreenCover(isPresented: $showScreen) {
      ZStack(alignment: .topTrailing) {
        ScreenFrame(session: session).ignoresSafeArea()
        Button("Close") { showScreen = false }
          .padding(8)
          .background(.thinMaterial, in: Capsule())
          .padding()
          .accessibilityIdentifier("viewer.screen.close")
      }
    }
  }

  @ViewBuilder private var frameView: some View {
    switch frame {
    case .screen:
      Button("Open full screen") { showScreen = true }.buttonStyle(.bordered).accessibilityIdentifier("viewer.screen.open")
      Text("A SurfaceViewController presented full screen.").font(.caption).foregroundColor(.secondary)
    case .block:
      VStack(alignment: .leading, spacing: 6) {
        SizeControl(title: "Width", value: $width, range: 80...1000, id: "viewer.block.width")
        SizeControl(title: "Height", value: $height, range: 40...1000, id: "viewer.block.height")
        BlockFrame(session: session, width: width, height: height)
          .frame(maxWidth: .infinity, alignment: .center)
        HostFacts(session: session)
      }
    case .cell:
      Stepper("Rows \(rows)", value: $rows, in: 1...12)
      // One host per row, each with its own descriptor id; the rows are cells of a native list (UIKit-backed List).
      List {
        ForEach(0..<rows, id: \.self) { index in
          CellFrame(session: session, index: index)
            .frame(height: 120)
            .listRowInsets(EdgeInsets())
            .accessibilityIdentifier("viewer.cell.\(index)")
        }
      }
      .listStyle(.plain)
      .frame(height: CGFloat(rows) * 121)
      .accessibilityIdentifier("viewer.cells")
      HostFacts(session: session)
    }
  }

  private func apply() {
    switch form.props() {
    case .success(let props):
      formErrors = []
      session.apply(props)
    case .failure(let errors):
      formErrors = errors.messages
    }
  }
}

/// A titled group of the detail screen.
private func card<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
  VStack(alignment: .leading, spacing: 10) {
    Text(title.uppercased()).font(.caption.weight(.semibold)).foregroundColor(.secondary)
    content()
  }
  .frame(maxWidth: .infinity, alignment: .leading)
  .padding(12)
  .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12))
}

/// What the viewer can tell about the open hosts through the public API.
struct HostFacts: View {
  @ObservedObject var session: SurfaceSession

  var body: some View {
    let ids = session.openHostIds
    VStack(alignment: .leading, spacing: 2) {
      Text("Hosts \(ids.count) · mounts \(ids.map { session.mounts[$0, default: 0] }.map(String.init).joined(separator: ","))")
        .accessibilityIdentifier("viewer.hosts")
      Text("Ids \(ids.map { String($0.prefix(8)) }.joined(separator: ","))").accessibilityIdentifier("viewer.hosts.ids")
      Text("States \(ids.map { session.states[$0] ?? "?" }.joined(separator: ","))").accessibilityIdentifier("viewer.hosts.states")
    }
    .font(.caption2)
    .foregroundColor(.secondary)
  }
}

/// A slider with − and + buttons (20 pt steps) for the block's width or height.
struct SizeControl: View {
  let title: String
  @Binding var value: Double
  let range: ClosedRange<Double>
  let id: String

  var body: some View {
    HStack {
      Text("\(title) \(Int(value))").monospacedDigit().frame(width: 96, alignment: .leading)
      Button { value = max(range.lowerBound, value - 20) } label: { Image(systemName: "minus.circle") }
        .buttonStyle(.borderless)
        .accessibilityIdentifier("\(id).minus")
      Slider(value: $value, in: range, step: 10).accessibilityIdentifier(id)
      Button { value = min(range.upperBound, value + 20) } label: { Image(systemName: "plus.circle") }
        .buttonStyle(.borderless)
        .accessibilityIdentifier("\(id).plus")
    }
  }
}
