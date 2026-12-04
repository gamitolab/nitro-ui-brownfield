import UIKit

/// The native cell of the comparison. Its metrics are those of the React `TrailCell` that `TrailList` renders, so the
/// two lists draw the same compact cell (`size: .compact`): a 72 pt row, 8 pt side padding and gap, a 40 pt tile with
/// an 8 pt radius (the photo, or the trail's initial on a hairline tile for the Text cell), then a left-aligned column,
/// centred vertically: a 14/18 semibold name, a 12/16 muted "distance · ascent" line, and the difficulty in a pill.
/// The full size (`size: .full`, a full-width list in the solo runs) keeps the 72 pt row: 16 pt side padding, 12 pt gap,
/// a 48 pt tile, a 16/22 semibold name, a 13/18 muted "region · distance · ascent" line and the pill at the end.
final class TrailCell: UICollectionViewCell {
  enum Size { case compact, full }

  static let reuseIdentifier = "TrailCell"
  static let height: CGFloat = 72
  static let tileSize: CGFloat = 40
  static let fullTileSize: CGFloat = 48

  private let photo = UIImageView()
  private let initial = makeLabel(font: UIFont.systemFont(ofSize: 17, weight: .semibold), lines: 1)
  private let name = makeLabel(font: UIFont.systemFont(ofSize: 14, weight: .semibold), lines: 1)
  private let subtitle = makeLabel(font: UIFont.systemFont(ofSize: 12), color: Palette.muted, lines: 1)
  private let pill = PillLabel()  // under the subtitle (compact)
  private let endPill = PillLabel()  // at the row's end (full)
  private let texts = UIStackView()
  private let row = UIStackView()
  private var size = Size.compact
  private var tileWidth: NSLayoutConstraint!
  private var tileHeight: NSLayoutConstraint!
  private var nameHeight: NSLayoutConstraint!
  private var subtitleHeight: NSLayoutConstraint!
  private var rowLeading: NSLayoutConstraint!
  private var rowTrailing: NSLayoutConstraint!

  override init(frame: CGRect) {
    super.init(frame: frame)
    contentView.backgroundColor = Palette.paper
    for label in [initial, name, subtitle] { label.adjustsFontForContentSizeCategory = false }
    photo.contentMode = .scaleAspectFill
    photo.layer.cornerRadius = 8
    photo.clipsToBounds = true
    photo.backgroundColor = Palette.hairline
    initial.textAlignment = .center
    initial.translatesAutoresizingMaskIntoConstraints = false
    photo.addSubview(initial)

    // Each size has its own pill, so no view moves between stacks; the unused one is hidden (a stack view leaves hidden
    // views out). A pill keeps its text's width; in the full cell the text column takes the rest and truncates.
    endPill.isHidden = true
    for label in [pill, endPill] {
      label.setContentHuggingPriority(.required, for: .horizontal)
      label.setContentCompressionResistancePriority(.required, for: .horizontal)
    }
    for label in [name, subtitle] { label.setContentCompressionResistancePriority(.defaultLow - 1, for: .horizontal) }
    // A stack view has no intrinsic width, so hugging cannot make the text column the one that grows; this weak,
    // greedy width does.
    let greedy = texts.widthAnchor.constraint(equalToConstant: 10_000)
    greedy.priority = .defaultLow - 2
    greedy.isActive = true

    for label in [name, subtitle] { label.lineBreakMode = .byTruncatingTail }
    // Line heights of the React text: 18 for the name, 16 for the subtitle.
    nameHeight = name.heightAnchor.constraint(equalToConstant: 18)
    subtitleHeight = subtitle.heightAnchor.constraint(equalToConstant: 16)
    [name, subtitle, pill].forEach(texts.addArrangedSubview)
    texts.axis = .vertical
    texts.alignment = .leading
    [photo, texts, endPill].forEach(row.addArrangedSubview)
    row.alignment = .center
    row.spacing = 8
    row.translatesAutoresizingMaskIntoConstraints = false
    contentView.addSubview(row)
    tileWidth = photo.widthAnchor.constraint(equalToConstant: Self.tileSize)
    tileHeight = photo.heightAnchor.constraint(equalToConstant: Self.tileSize)
    rowLeading = row.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 8)
    rowTrailing = row.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -8)
    NSLayoutConstraint.activate([
      tileWidth, tileHeight, nameHeight, subtitleHeight, rowLeading, rowTrailing,
      initial.centerXAnchor.constraint(equalTo: photo.centerXAnchor),
      initial.centerYAnchor.constraint(equalTo: photo.centerYAnchor),
      row.centerYAnchor.constraint(equalTo: contentView.centerYAnchor),
    ])
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func show(_ trail: Trail, cell: CompareSettings.Cell, size: Size = .compact) {
    apply(size)
    name.text = trail.name
    let distance = "\(String(format: "%.1f", locale: Locale(identifier: "en_US_POSIX"), trail.distanceKm)) km · "
      + "\(CompareSettings.itemsText(trail.ascentM)) m"
    subtitle.text = size == .full ? "\(trail.region) · \(distance)" : distance
    pill.text = trail.difficulty
    endPill.text = trail.difficulty
    let tile = size == .full ? Self.fullTileSize : Self.tileSize
    switch cell {
    case .image:
      photo.image = Thumbnails.image(named: trail.image, side: tile, scale: traitCollection.displayScale > 0 ? traitCollection.displayScale : UIScreen.main.scale)
      initial.isHidden = true
    case .text:
      photo.image = nil
      initial.text = String(trail.name.prefix(1))
      initial.isHidden = false
    }
  }

  /// Switches the metrics between the compact and the full cell; a no-op when the size does not change.
  private func apply(_ size: Size) {
    guard size != self.size else { return }
    self.size = size
    let full = size == .full
    tileWidth.constant = full ? Self.fullTileSize : Self.tileSize
    tileHeight.constant = tileWidth.constant
    nameHeight.constant = full ? 22 : 18
    subtitleHeight.constant = full ? 18 : 16
    name.font = UIFont.systemFont(ofSize: full ? 16 : 14, weight: .semibold)
    subtitle.font = UIFont.systemFont(ofSize: full ? 13 : 12)
    row.spacing = full ? 12 : 8
    rowLeading.constant = full ? 16 : 8
    rowTrailing.constant = full ? -16 : -8
    pill.isHidden = full
    endPill.isHidden = !full
  }
}

/// The difficulty pill: a 12 pt muted label with 2 pt vertical and 8 pt horizontal padding on the page colour, fully
/// rounded (18 pt high). Being a label, it has an intrinsic width, so stack views keep it at its text's width.
final class PillLabel: UILabel {
  private let insets = UIEdgeInsets(top: 2, left: 8, bottom: 2, right: 8)

  override init(frame: CGRect) {
    super.init(frame: frame)
    font = UIFont.systemFont(ofSize: 12)
    textColor = Palette.muted
    adjustsFontForContentSizeCategory = false
    backgroundColor = Palette.page
    layer.cornerRadius = 9
    clipsToBounds = true
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override var intrinsicContentSize: CGSize {
    let size = super.intrinsicContentSize
    return CGSize(width: size.width + insets.left + insets.right, height: size.height + insets.top + insets.bottom)
  }

  override func drawText(in rect: CGRect) { super.drawText(in: rect.inset(by: insets)) }
}

/// Trail photos decoded once at the tile's size in pixels (40 pt times the screen scale) and kept for reuse while the
/// list scrolls, as the Nitro UI list is given each photo decoded once (see `trailImage` in the surfaces project).
@MainActor
enum Thumbnails {
  private static var cache: [String: UIImage] = [:]

  static func image(named name: String, side: CGFloat, scale: CGFloat) -> UIImage? {
    let key = "\(name)@\(Int(side * scale))"
    if let image = cache[key] { return image }
    guard let source = UIImage(named: name) else { return nil }
    let format = UIGraphicsImageRendererFormat()
    format.scale = scale
    let image = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { _ in
      source.draw(in: CGRect(x: 0, y: 0, width: side, height: side))
    }
    cache[key] = image
    return image
  }
}
