import ShowcaseInstruments
import UIKit

/// Charts, the root of the Charts tab (and pushed from a solo run result): the chart switch (Frame interval,
/// Memory, First frame) and one chart sheet at a time with its caption and conditions. "Video layout" opens the three
/// charts on one screen.
final class ChartsViewController: UIViewController {
  private let initial: ChartKind
  private let actions = ChartActions()
  private var sheets: [ChartKind: ChartSheetView] = [:]
  private var switchButtons: [ChartKind: UIButton] = [:]
  private let holder = vstack([], spacing: 0)
  private(set) var selected: ChartKind

  init(initial: ChartKind = .frame) {
    self.initial = initial
    selected = initial
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override func viewDidLoad() {
    super.viewDidLoad()
    title = Destination.charts.title
    view.backgroundColor = Palette.page
    view.accessibilityIdentifier = "screen.charts"
    if navigationController?.viewControllers.first !== self { navigationItem.largeTitleDisplayMode = .never }
    let video = UIBarButtonItem(title: "Video layout", primaryAction: UIAction { [weak self] _ in self?.openVideoLayout() })
    video.accessibilityIdentifier = "charts.videoLayout"
    navigationItem.rightBarButtonItem = video
    actions.screen = self
    actions.install(in: view)
    sheets = [.frame: FrameIntervalSheet(actions: actions), .memory: MemorySheet(actions: actions),
              .firstFrame: FirstFrameSheet(actions: actions)]

    let scroll = UIScrollView()
    scroll.alwaysBounceVertical = true
    scroll.accessibilityIdentifier = "charts.scroll"
    let column = vstack([makeSwitch(), holder], spacing: Metrics.space2)
    column.translatesAutoresizingMaskIntoConstraints = false
    scroll.translatesAutoresizingMaskIntoConstraints = false
    scroll.addSubview(column)
    view.addSubview(scroll)
    NSLayoutConstraint.activate([
      scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
      scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      column.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 4),
      column.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -Metrics.space6),
      column.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: Metrics.space4),
      column.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -Metrics.space4),
    ])
    show(initial)
  }

  /// As designed: three options, the current one filled with a check.
  private func makeSwitch() -> UIView {
    let buttons = ChartKind.allCases.map { kind -> UIButton in
      let button = UIButton(configuration: .plain(), primaryAction: UIAction { [weak self] _ in self?.show(kind) })
      button.accessibilityIdentifier = "charts.switch.\(kind.rawValue)"
      button.layer.cornerRadius = Metrics.radiusControl
      button.layer.borderWidth = 1
      switchButtons[kind] = button
      return button
    }
    let row = UIStackView(arrangedSubviews: buttons)
    row.distribution = .fillEqually
    row.spacing = 2
    row.heightAnchor.constraint(equalToConstant: 44).isActive = true
    row.accessibilityIdentifier = "charts.switch"
    return row
  }

  func show(_ kind: ChartKind) {
    selected = kind
    for (option, button) in switchButtons {
      let on = option == kind
      var configuration = UIButton.Configuration.plain()
      configuration.title = option.title
      // No checkmark: "Frame interval" needs the whole segment at 402 pt. The fill, border and weight mark the selection.
      configuration.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 4, bottom: 6, trailing: 4)
      configuration.baseForegroundColor = Palette.ink
      configuration.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
        var attributes = attributes
        attributes.font = UIFont.systemFont(ofSize: 14, weight: on ? .bold : .regular)
        return attributes
      }
      configuration.titleLineBreakMode = .byTruncatingTail
      button.configuration = configuration
      button.backgroundColor = on ? Palette.hostFill : Palette.paper
      button.layer.borderColor = (on ? Palette.hostDeep : Palette.hairline).resolvedColor(with: traitCollection).cgColor
      button.layer.borderWidth = on ? 1.5 : 1
      button.accessibilityValue = on ? "selected" : nil
      button.accessibilityTraits = on ? [.button, .selected] : .button
    }
    holder.arrangedSubviews.forEach { $0.removeFromSuperview() }
    if let sheet = sheets[kind] { holder.addArrangedSubview(sheet) }
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    show(selected)
  }

  private func openVideoLayout() {
    navigationController?.pushViewController(ChartsBoardViewController(), animated: true)
  }
}

/// Charts, video layout: the three charts on one screen, as drawn for a 1194 × 834 tablet in landscape. Width
/// driven: at 1,000 pt or more, frame interval across the top with its summary at the side, memory and first frame in
/// two columns below and the conditions in the bar; narrower, the same three sheets stacked in a scroll view.
final class ChartsBoardViewController: UIViewController {
  static let wideWidth: CGFloat = 1_000

  private let actions = ChartActions()
  private var frameSheet: ChartSheetView!
  private var memorySheet: ChartSheetView!
  private var firstFrameSheet: ChartSheetView!
  private let lower = UIStackView()
  private let column = vstack([], spacing: Metrics.space4)
  private var isWide: Bool?

  override func viewDidLoad() {
    super.viewDidLoad()
    title = Destination.charts.title
    navigationItem.largeTitleDisplayMode = .never
    view.backgroundColor = Palette.page
    view.accessibilityIdentifier = "screen.chartsBoard"
    actions.screen = self
    actions.install(in: view)
    frameSheet = FrameIntervalSheet(actions: actions)
    memorySheet = MemorySheet(actions: actions)
    firstFrameSheet = FirstFrameSheet(actions: actions)
    for sheet in [frameSheet!, memorySheet!, firstFrameSheet!] { sheet.showsConditions = false }
    let conditions = ConditionsView(ConditionsProbe.current(), style: .line)
    conditions.accessibilityIdentifier = "board.conditions"
    lower.spacing = Metrics.space4
    lower.alignment = .top
    lower.distribution = .fillEqually
    column.addArrangedSubview(conditions)
    column.addArrangedSubview(frameSheet)
    column.addArrangedSubview(lower)
    column.accessibilityIdentifier = "board.layout"

    let scroll = UIScrollView()
    scroll.alwaysBounceVertical = true
    column.translatesAutoresizingMaskIntoConstraints = false
    scroll.translatesAutoresizingMaskIntoConstraints = false
    scroll.addSubview(column)
    view.addSubview(scroll)
    NSLayoutConstraint.activate([
      scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
      scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      column.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: Metrics.space2),
      column.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -Metrics.space6),
      column.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: Metrics.space6),
      column.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -Metrics.space6),
    ])
  }

  override func viewWillLayoutSubviews() {
    super.viewWillLayoutSubviews()
    let wide = view.bounds.width >= Self.wideWidth
    guard wide != isWide else { return }
    isWide = wide
    // The same three sheets: side by side below the frame interval when wide, one under the other otherwise.
    lower.axis = wide ? .horizontal : .vertical
    lower.distribution = wide ? .fillEqually : .fill
    lower.alignment = wide ? .top : .fill
    lower.arrangedSubviews.forEach { $0.removeFromSuperview() }
    lower.addArrangedSubview(memorySheet)
    lower.addArrangedSubview(firstFrameSheet)
    for sheet in [frameSheet!, memorySheet!, firstFrameSheet!] { sheet.wide = wide }
    column.accessibilityValue = wide ? "wide" : "stacked"
  }
}
