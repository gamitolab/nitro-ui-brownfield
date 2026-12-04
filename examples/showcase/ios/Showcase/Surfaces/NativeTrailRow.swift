import UIKit

/// A plain UIKit row: photo, name, subtitle (the sheet case of Surfaces). Compare uses `TrailCell`.
final class NativeTrailRow: UIView {
  init(trail: Trail) {
    super.init(frame: .zero)
    backgroundColor = Palette.paper
    layer.cornerRadius = Metrics.radiusControl
    accessibilityIdentifier = "home.nativeRow"

    let photo = UIImageView(image: UIImage(named: trail.image))
    photo.layer.cornerRadius = Metrics.radiusThumb
    photo.clipsToBounds = true
    photo.contentMode = .scaleAspectFill
    photo.accessibilityIdentifier = "home.nativeRow.photo"

    let name = UILabel()
    name.text = trail.name
    name.font = UIFont.systemFont(ofSize: 16, weight: .semibold)
    name.textColor = Palette.ink
    let detail = UILabel()
    detail.text = "\(trail.region) · \(String(format: "%.1f", trail.distanceKm)) km · \(trail.ascentM) m"
    detail.font = Typography.caption
    detail.textColor = Palette.muted
    let tag = UILabel()
    tag.text = "NATIVE"
    tag.font = Typography.micro
    tag.textColor = Palette.hostDeep

    let texts = UIStackView(arrangedSubviews: [name, detail])
    texts.axis = .vertical
    let row = UIStackView(arrangedSubviews: [photo, texts, tag])
    row.alignment = .center
    row.spacing = Metrics.space3
    row.translatesAutoresizingMaskIntoConstraints = false
    addSubview(row)
    NSLayoutConstraint.activate([
      photo.widthAnchor.constraint(equalToConstant: 48),
      photo.heightAnchor.constraint(equalToConstant: 48),
      heightAnchor.constraint(equalToConstant: 72),
      row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: Metrics.space4),
      row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -Metrics.space4),
      row.centerYAnchor.constraint(equalTo: centerYAnchor),
    ])
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }
}
