import UIKit

/// The native home screen: one button per scenario, and the log of results below.
final class HomeViewController: UIViewController {
  private let runner: ScenarioRunner
  private let log = UITextView()

  init(runner: ScenarioRunner) {
    self.runner = runner
    super.init(nibName: nil, bundle: nil)
  }

  required init?(coder: NSCoder) { fatalError("not used") }

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Contract demo"
    view.backgroundColor = .systemBackground

    let buttons = UIStackView()
    buttons.axis = .vertical
    buttons.spacing = 4
    for scenario in ScenarioRunner.all + [Scenario(id: "all", title: "Run every scenario") { _ in }] {
      var configuration = UIButton.Configuration.bordered()
      configuration.title = scenario.title
      configuration.buttonSize = .small
      let button = UIButton(configuration: configuration, primaryAction: UIAction { [runner] _ in
        Task { await runner.run(scenario.id) }
      })
      button.contentHorizontalAlignment = .leading
      button.accessibilityIdentifier = "scenario.\(scenario.id)"
      buttons.addArrangedSubview(button)
    }
    let scroll = UIScrollView()
    scroll.addSubview(buttons)
    buttons.translatesAutoresizingMaskIntoConstraints = false

    log.isEditable = false
    log.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
    log.accessibilityIdentifier = "log"
    log.backgroundColor = .secondarySystemBackground
    log.text = DemoLog.lines.joined(separator: "\n")
    DemoLog.onLine = { [weak self] line in self?.append(line) }

    let column = UIStackView(arrangedSubviews: [scroll, log])
    column.axis = .vertical
    column.spacing = 8
    column.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(column)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 8),
      column.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
      column.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
      column.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
      scroll.heightAnchor.constraint(equalTo: column.heightAnchor, multiplier: 0.55),
      buttons.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
      buttons.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
      buttons.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
      buttons.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
      buttons.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor),
    ])
  }

  private func append(_ line: String) {
    log.text = log.text.isEmpty ? line : "\(log.text!)\n\(line)"
    log.scrollRangeToVisible(NSRange(location: (log.text as NSString).length, length: 0))
  }
}
