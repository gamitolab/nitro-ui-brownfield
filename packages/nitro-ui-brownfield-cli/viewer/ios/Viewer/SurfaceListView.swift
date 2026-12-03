import SwiftUI
import ViewerArtifact

/// The surfaces of the artifact: names from the typed catalogue (`<Name>.surfaces`), schema and presets from the data.
/// A surface the data has and this build's catalogue lacks (the contract changed and the framework copied in is newer
/// than the viewer, or the other way round) is still listed and openable: it opens through a descriptor like any other.
struct SurfaceListView: View {
  let rows: [Row]
  let data: ViewerData
  let loadError: String?
  @ObservedObject private var timings = TimingsStore.shared

  struct Row: Identifiable {
    var id: String { name }
    let name: String
    let entry: SurfaceEntry
    let inCatalogue: Bool
    let inContract: Bool
  }

  init(catalogue: [String], loaded: (data: ViewerData, error: String?)) {
    data = loaded.data
    loadError = loaded.error
    let entries = Dictionary(uniqueKeysWithValues: loaded.data.surfaces.map { ($0.name, $0) })
    let names = Set(catalogue).union(entries.keys).sorted()
    rows = names.map { name in
      Row(
        name: name,
        entry: entries[name] ?? SurfaceEntry(name: name, fields: [], initialProps: [:], presets: []),
        inCatalogue: catalogue.contains(name),
        inContract: entries[name] != nil)
    }
  }

  var body: some View {
    NavigationView {
      List {
        Section {
          ForEach(rows) { row in
            NavigationLink(destination: SurfaceScreen(entry: row.entry)) {
              VStack(alignment: .leading, spacing: 2) {
                Text(row.name).font(.headline)
                Text(subtitle(row)).font(.caption).foregroundColor(.secondary)
              }
            }
            .accessibilityIdentifier("surface.\(row.name)")
          }
        } header: {
          Text("\(Artifact.name) \(data.artifact.version) · \(rows.count) surfaces")
        }
        if let loadError {
          Section("Data") { Text(loadError).foregroundColor(.red).accessibilityIdentifier("viewer.data.error") }
        }
        if !data.problems.isEmpty {
          Section("Invalid presets (left out)") {
            ForEach(data.problems, id: \.self) { problem in
              Text("\(problem.file): \(problem.path.isEmpty ? "" : "\(problem.path): ")\(problem.reason)").font(.caption)
            }
          }
        }
        Section {
          NavigationLink("Timings", destination: TimingsView()).accessibilityIdentifier("viewer.timings")
        } footer: {
          Text("Runtime: \(timings.runtimeState)").accessibilityIdentifier("viewer.runtime.state")
        }
      }
      .navigationTitle("Surfaces")
    }
    .navigationViewStyle(.stack)
  }

  private func subtitle(_ row: Row) -> String {
    var parts = ["\(row.entry.fields.count) props", "\(row.entry.presets.count) presets"]
    if !row.inCatalogue { parts.append("not in this build's catalogue") }
    if !row.inContract { parts.append("no schema in viewer.json") }
    return parts.joined(separator: " · ")
  }
}

/// The four boot stages and the mount of each surface opened, as the library reports them.
struct TimingsView: View {
  @ObservedObject private var timings = TimingsStore.shared

  var body: some View {
    List {
      Section("Boot (\(timings.runtimeState))") {
        if timings.boot.isEmpty { Text("No boot report yet") }
        ForEach(Array(timings.boot.enumerated()), id: \.offset) { _, stage in
          HStack {
            Text(stage.stage.rawValue)
            Spacer()
            Text(stage.outcome.description).monospacedDigit()
          }
          .accessibilityElement(children: .combine)
          .accessibilityIdentifier("timing.boot.\(stage.stage.rawValue)")
        }
      }
      Section("Mounts") {
        if timings.mounts.isEmpty { Text("Open a surface") }
        ForEach(timings.mounts) { mount in
          VStack(alignment: .leading) {
            Text("\(mount.surface) · \(mount.frame)")
            Text("mount \(mount.outcome.description)").font(.caption).monospacedDigit()
          }
          .accessibilityElement(children: .combine)
          .accessibilityIdentifier("timing.mount.\(mount.surface).\(mount.frame)")
        }
      }
    }
    .navigationTitle("Timings")
  }
}
