import ShowcaseUI
import UIKit

/// The header of a list column: the owner tag and, in mono, what draws the list.
/// `innerLeading` is true for the right column: its inner side faces the link control on the seam.
@MainActor func makeColumnHeader(tag: String, tone: TagLabel.Tone, caption: String, identifier: String, innerLeading: Bool) -> UIView {
  let header = vstack([hstack([TagLabel(tag, tone: tone), UIView()]),
                       makeLabel(caption, font: UIFont.monospacedSystemFont(ofSize: 12, weight: .regular), color: Palette.muted, lines: 1)],
                      spacing: 2)
  header.accessibilityIdentifier = identifier
  header.isLayoutMarginsRelativeArrangement = true
  header.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 6, leading: innerLeading ? 28 : 8, bottom: 6, trailing: innerLeading ? 8 : 28)
  header.heightAnchor.constraint(equalToConstant: 48).isActive = true
  return header
}

/// The left column: the native list, a `UICollectionView` of `TrailCell`s. The rows repeat the ten trails in order
/// (`trails[index % 10]`), as the React side does. With 0 items it draws the same line as `TrailList`. `size` is the cell:
/// compact in Compare's half-width columns, full for the full-width list of a solo run.
@MainActor
final class NativeListColumn: UIView, UICollectionViewDataSource {
  let collectionView: UICollectionView
  private let empty = makeLabel("No trails. Set Items above 0.", font: Typography.caption, color: Palette.muted)
  private var settings = CompareSettings.current
  private let size: TrailCell.Size

  init(size: TrailCell.Size = .compact) {
    self.size = size
    // One full-width column of 72 pt rows.
    let size = NSCollectionLayoutSize(widthDimension: .fractionalWidth(1), heightDimension: .absolute(TrailCell.height))
    let group = NSCollectionLayoutGroup.vertical(layoutSize: size, subitems: [NSCollectionLayoutItem(layoutSize: size)])
    let layout = UICollectionViewCompositionalLayout(section: NSCollectionLayoutSection(group: group))
    collectionView = UICollectionView(frame: .zero, collectionViewLayout: layout)
    super.init(frame: .zero)
    accessibilityIdentifier = "compare.native"
    backgroundColor = Palette.paper
    layer.borderWidth = 1
    collectionView.backgroundColor = Palette.paper
    collectionView.register(TrailCell.self, forCellWithReuseIdentifier: TrailCell.reuseIdentifier)
    collectionView.dataSource = self
    collectionView.accessibilityIdentifier = "compare.native.list"
    empty.textAlignment = .center
    empty.accessibilityIdentifier = "compare.native.empty"
    let emptyHolder = UIView()
    empty.translatesAutoresizingMaskIntoConstraints = false
    emptyHolder.addSubview(empty)
    NSLayoutConstraint.activate([
      empty.centerYAnchor.constraint(equalTo: emptyHolder.centerYAnchor),
      empty.leadingAnchor.constraint(equalTo: emptyHolder.leadingAnchor, constant: 16),
      empty.trailingAnchor.constraint(equalTo: emptyHolder.trailingAnchor, constant: -16),
    ])
    collectionView.backgroundView = emptyHolder

    let header = makeColumnHeader(tag: "native list", tone: .host, caption: "UICollectionView", identifier: "compare.native.header", innerLeading: false)
    let rule = UIView()
    rule.backgroundColor = Palette.hairline
    rule.heightAnchor.constraint(equalToConstant: 1).isActive = true
    let column = vstack([header, rule, collectionView], spacing: 0)
    column.translatesAutoresizingMaskIntoConstraints = false
    addSubview(column)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: topAnchor, constant: 1),
      column.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -1),
      column.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 1),
      column.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -1),
    ])
    apply(settings)
    refreshEdge()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  /// Reloads with the given items and cell.
  func apply(_ settings: CompareSettings) {
    self.settings = settings
    empty.isHidden = settings.items > 0
    collectionView.reloadData()
    if settings.items > 0 { collectionView.setContentOffset(.zero, animated: false) }
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    refreshEdge()
  }

  private func refreshEdge() { layer.borderColor = Palette.hairline.resolvedColor(with: traitCollection).cgColor }

  func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int { settings.items }

  func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
    let cell = collectionView.dequeueReusableCell(withReuseIdentifier: TrailCell.reuseIdentifier, for: indexPath)
    (cell as? TrailCell)?.show(Trails.all[indexPath.item % Trails.all.count], cell: settings.cell, size: size)
    return cell
  }
}

/// The right column: the `TrailList` surface in a surface slot (its edge, its host-drawn fallback with "Retry"), under
/// the column header. While the surface mounts, skeleton rows cover it. Each time the surface goes `live` (a mount or a
/// retry) and after each props update, `lookup` looks for the list's scroll view again.
@MainActor
final class SurfaceListColumn: UIView {
  /// The settings the slot's closures read: they exist before this view does.
  @MainActor private final class Current {
    var settings = CompareSettings.current
    var size = TrailList.CellSize.compact
    var cell: TrailList.CellKind { settings.cell == .image ? .image : .text }
    /// The appearance UIKit is resolving right now (it sets the current trait collection during trait changes).
    var scheme: TrailList.ColorScheme { UITraitCollection.current.isDark ? .dark : .light }
    // Only items, cell and the appearance: `TrailList` filters (and ignores items) once maxKm or easyOnly is passed.
    func props() -> SurfaceProps { TrailList.props(items: Double(settings.items), cell: cell, size: size, colorScheme: scheme) }
    func make() -> SurfaceHostView { TrailList.view(items: Double(settings.items), cell: cell, size: size, colorScheme: scheme) }
  }

  let slot: SurfaceSlotView
  let lookup = ScrollViewLookup()
  private let current: Current
  private let skeleton = SkeletonRowsView()
  /// Called after a state change of the surface and after each change of the lookup.
  var onChange: (() -> Void)?

  /// `size` is the cell: compact in Compare's half-width column, full for the full-width list of a solo run.
  init(size: TrailList.CellSize = .compact) {
    let current = Current()
    current.size = size
    self.current = current
    slot = SurfaceSlotView(name: "TrailList", height: nil, showsTag: false, make: { current.make() }, props: { current.props() })
    super.init(frame: .zero)
    accessibilityIdentifier = "compare.react"
    slot.onState = { [weak self] state in self?.stateChanged(state) }
    lookup.onChange = { [weak self] in self?.onChange?() }

    let header = makeColumnHeader(tag: "Nitro UI list", tone: .react, caption: "surface TrailList", identifier: "compare.react.header", innerLeading: size == .compact)
    let column = vstack([header, slot], spacing: 0)
    column.translatesAutoresizingMaskIntoConstraints = false
    skeleton.translatesAutoresizingMaskIntoConstraints = false
    addSubview(column)
    addSubview(skeleton)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: topAnchor),
      column.bottomAnchor.constraint(equalTo: bottomAnchor),
      column.leadingAnchor.constraint(equalTo: leadingAnchor),
      column.trailingAnchor.constraint(equalTo: trailingAnchor),
      skeleton.topAnchor.constraint(equalTo: slot.topAnchor, constant: Metrics.borderPlate),
      skeleton.bottomAnchor.constraint(equalTo: slot.bottomAnchor, constant: -Metrics.borderPlate),
      skeleton.leadingAnchor.constraint(equalTo: slot.leadingAnchor, constant: Metrics.borderPlate),
      skeleton.trailingAnchor.constraint(equalTo: slot.trailingAnchor, constant: -Metrics.borderPlate),
    ])
    refresh()
    // A host that is already live (it never is at creation today) is searched at once.
    stateChanged(slot.state)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  /// Sends the items and cell with `updateProps`; the surface stays mounted. The list may be replaced by the render
  /// that follows, so the lookup checks its view again on the next turn of the main run loop.
  func apply(_ settings: CompareSettings) {
    current.settings = settings
    traitCollection.performAsCurrent { slot.update(current.props()) }
    Task { @MainActor [weak self] in
      self?.lookup.revalidate()
      self?.onChange?()
    }
  }

  /// Closes the surface and releases its host (a solo run's list, after its run).
  func close() {
    lookup.reset()
    slot.close()
  }

  private func stateChanged(_ state: SurfaceState) {
    if case .live = state, let host = slot.host {
      lookup.start(in: host)
    } else {
      lookup.reset()
    }
    refresh()
    onChange?()
  }

  private func refresh() {
    switch slot.state {
    case .described, .mounting: skeleton.isHidden = false
    default: skeleton.isHidden = true
    }
    accessibilityValue = SurfaceTracker.describe(slot.state)
  }
}

/// Skeleton rows in the shape of the trail cell, shown while a list surface mounts.
@MainActor
final class SkeletonRowsView: UIView {
  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = Palette.paper
    clipsToBounds = true
    isUserInteractionEnabled = false
    accessibilityIdentifier = "compare.react.skeleton"
    accessibilityLabel = "TrailList is mounting"
    var rows: [UIView] = []
    for _ in 0..<8 {
      func bar(_ width: CGFloat, _ height: CGFloat, radius: CGFloat = 4) -> UIView {
        let view = UIView()
        view.backgroundColor = Palette.hairline
        view.layer.cornerRadius = radius
        view.widthAnchor.constraint(equalToConstant: width).isActive = true
        view.heightAnchor.constraint(equalToConstant: height).isActive = true
        return view
      }
      let texts = vstack([bar(90, 14), bar(60, 12)], spacing: 8, alignment: .leading)
      let row = hstack([bar(TrailCell.tileSize, TrailCell.tileSize, radius: 8), texts, UIView()], spacing: 8)
      row.isLayoutMarginsRelativeArrangement = true
      row.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 0, leading: 8, bottom: 0, trailing: 8)
      row.heightAnchor.constraint(equalToConstant: TrailCell.height).isActive = true
      rows.append(row)
    }
    let column = vstack(rows, spacing: 0)
    column.translatesAutoresizingMaskIntoConstraints = false
    addSubview(column)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: topAnchor),
      column.leadingAnchor.constraint(equalTo: leadingAnchor),
      column.trailingAnchor.constraint(equalTo: trailingAnchor),
    ])
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }
}
