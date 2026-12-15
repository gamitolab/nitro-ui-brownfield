import HostUI
import UIKit

/// The app's own root screen: a native list. Each row opens a screen that shows a React surface.
final class HomeViewController: UITableViewController {
  private struct Row {
    let id: String
    let title: String
    let open: (HomeViewController) -> Void
  }

  private let rows: [Row] = [
    Row(id: "home.fullScreen", title: "Full-screen React surface") { $0.push(ProfileScreen.make()) },
    Row(id: "home.embedded", title: "Embedded React block") { $0.push(EmbeddedBlockViewController()) },
    Row(id: "home.note", title: "Keyboard and resize") { $0.push(EmbeddedNoteViewController()) },
  ]

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Native app"
    tableView.accessibilityIdentifier = "home.list"
    tableView.register(UITableViewCell.self, forCellReuseIdentifier: "cell")
  }

  /// Opens one row's screen at launch when the app starts with `-HostOpenScreen <row id>`, for example
  /// `xcrun simctl launch <device> <bundle id> -HostOpenScreen home.note`: a way to reach a screen without a tap.
  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    guard !openedAtLaunch else { return }
    openedAtLaunch = true
    guard let id = UserDefaults.standard.string(forKey: "HostOpenScreen"), let row = rows.first(where: { $0.id == id }) else { return }
    row.open(self)
  }

  private var openedAtLaunch = false

  override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { rows.count }

  override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
    let cell = tableView.dequeueReusableCell(withIdentifier: "cell", for: indexPath)
    var content = cell.defaultContentConfiguration()
    content.text = rows[indexPath.row].title
    cell.contentConfiguration = content
    cell.accessoryType = .disclosureIndicator
    cell.accessibilityIdentifier = rows[indexPath.row].id
    return cell
  }

  override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
    tableView.deselectRow(at: indexPath, animated: true)
    rows[indexPath.row].open(self)
  }

  private func push(_ controller: UIViewController) {
    navigationController?.pushViewController(controller, animated: true)
  }
}

/// Logs every state change and timing report of the hosts it observes.
final class SurfaceLogger: SurfaceHostDelegate {
  static let shared = SurfaceLogger()

  func surfaceHost(_ host: any SurfaceHost, didChange state: SurfaceState) {
    NSLog("[host] surface=%@ name=%@ state=%@", host.descriptor.id, host.descriptor.name, String(describing: state))
  }

  func surfaceHost(_ host: any SurfaceHost, didReport timings: SurfaceTimings) {
    let boot = timings.boot.map { "\($0.stage.rawValue)=\($0.outcome)" }.joined(separator: " ")
    NSLog("[host] timings surface=%@ name=%@ %@ mount=%@", timings.surfaceId, host.descriptor.name, boot, timings.mount.outcome.description)
  }
}

/// A short text for a surface state, shown by the embedded block's screen and read by the UI tests.
func describe(_ state: SurfaceState) -> String {
  switch state {
  case .described: return "described"
  case .mounting: return "mounting"
  case .live: return "live"
  case .closed: return "closed"
  case .suspended: return "suspended"
  case .failed(let failure): return "failed: \(failure.cause.stringValue)"
  }
}
