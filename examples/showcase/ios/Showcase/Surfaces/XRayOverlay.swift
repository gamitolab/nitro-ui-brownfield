import UIKit

/// X-ray: outlines who owns each region of a screen. Native regions get a dashed host-blue outline 4 pt outside them
/// and a "native" tag; React surfaces a solid amber outline and their surface's name. The overlay does not take
/// touches. Regions are given by the screen; the overlay follows them whenever it lays out (on every scroll frame).
///
/// The outline layers and tags are built once per `show` and only moved on layout: rebuilding them on every scroll
/// frame (new layers, new labels, an Auto Layout fitting pass per tag) was most of the main thread's work while
/// scrolling with X-ray on.
@MainActor
final class XRayOverlay: UIView {
  enum Owner { case native, react(String) }

  private struct Mark {
    let view: UIView
    let owner: Owner
    let outline: CAShapeLayer
    let tag: TagLabel
    let tagSize: CGSize
    var rect: CGRect = .null
  }

  private var marks: [Mark] = []

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    accessibilityIdentifier = "xray"
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  func show(_ regions: [(view: UIView, owner: Owner)]) {
    marks.forEach { $0.outline.removeFromSuperlayer(); $0.tag.removeFromSuperview() }
    marks = regions.map { region in
      let outline = CAShapeLayer()
      outline.fillColor = UIColor.clear.cgColor
      outline.lineWidth = 1.5
      let tag: TagLabel
      switch region.owner {
      case .native:
        outline.lineDashPattern = [6, 4]
        tag = TagLabel("native", tone: .host)
      case .react(let name):
        tag = TagLabel(name, tone: .react)
      }
      layer.addSublayer(outline)
      addSubview(tag)
      let size = tag.systemLayoutSizeFitting(UIView.layoutFittingCompressedSize)
      return Mark(view: region.view, owner: region.owner, outline: outline, tag: tag, tagSize: size)
    }
    applyColors()
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    // Moving a standalone layer's path animates by default; the outline must stick to its region.
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    for index in marks.indices {
      let mark = marks[index]
      let visible = mark.view.window != nil && !mark.view.isHidden
      mark.outline.isHidden = !visible
      mark.tag.isHidden = !visible
      guard visible else { continue }
      let rect = mark.view.convert(mark.view.bounds, to: self).insetBy(dx: -4, dy: -4)
      if rect.size != mark.rect.size {
        mark.outline.path = UIBezierPath(
          roundedRect: CGRect(origin: .zero, size: rect.size), cornerRadius: Metrics.radiusPlate).cgPath
      }
      mark.outline.frame = rect
      let size = mark.tagSize
      mark.tag.frame = CGRect(x: rect.maxX - size.width - 6, y: rect.minY - size.height / 2, width: size.width, height: size.height)
      marks[index].rect = rect
    }
    CATransaction.commit()
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    applyColors()
  }

  private func applyColors() {
    for mark in marks {
      switch mark.owner {
      case .native: mark.outline.strokeColor = Palette.host.resolvedColor(with: traitCollection).cgColor
      case .react: mark.outline.strokeColor = Palette.react.resolvedColor(with: traitCollection).cgColor
      }
    }
  }
}

/// A small drawing of where a surface sits in a native screen: host-blue frame and bars, dashed amber blocks.
final class StackDiagramView: UIView {
  enum Kind { case embedded, pushed, two, sheet }
  private let kind: Kind

  init(kind: Kind) {
    self.kind = kind
    super.init(frame: .zero)
    backgroundColor = .clear
    isOpaque = false
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override var intrinsicContentSize: CGSize { CGSize(width: 141, height: 56) }

  override func draw(_ rect: CGRect) {
    let frame = bounds.insetBy(dx: 1, dy: 1)
    let host = Palette.host.resolvedColor(with: traitCollection)
    let react = Palette.react.resolvedColor(with: traitCollection)
    let border = UIBezierPath(roundedRect: frame, cornerRadius: 6)
    host.setStroke()
    border.lineWidth = 1.5
    border.stroke()
    func bar(_ y: CGFloat, _ height: CGFloat = 6) {
      Palette.hostFill.resolvedColor(with: traitCollection).setFill()
      UIBezierPath(roundedRect: CGRect(x: frame.minX + 6, y: y, width: frame.width - 12, height: height), cornerRadius: 2).fill()
    }
    func block(_ rect: CGRect) {
      Palette.reactFill.resolvedColor(with: traitCollection).setFill()
      let path = UIBezierPath(roundedRect: rect, cornerRadius: 3)
      path.fill()
      react.setStroke()
      path.lineWidth = 1.2
      path.setLineDash([3, 2], count: 2, phase: 0)
      path.stroke()
    }
    let inner = frame.insetBy(dx: 6, dy: 6)
    switch kind {
    case .embedded:
      bar(inner.minY)
      block(CGRect(x: inner.minX, y: inner.minY + 10, width: inner.width, height: inner.height - 20))
      bar(inner.maxY - 6)
    case .pushed:
      bar(inner.minY, 5)
      block(CGRect(x: inner.minX, y: inner.minY + 9, width: inner.width, height: inner.height - 9))
    case .two:
      block(CGRect(x: inner.minX, y: inner.minY, width: inner.width, height: inner.height / 2 - 2))
      block(CGRect(x: inner.minX, y: inner.midY + 2, width: inner.width / 2, height: inner.height / 2 - 2))
    case .sheet:
      Palette.line.resolvedColor(with: traitCollection).withAlphaComponent(0.25).setFill()
      UIBezierPath(roundedRect: inner, cornerRadius: 3).fill()
      let sheet = CGRect(x: inner.minX, y: inner.minY + inner.height * 0.35, width: inner.width, height: inner.height * 0.65)
      Palette.paper.resolvedColor(with: traitCollection).setFill()
      UIBezierPath(roundedRect: sheet, cornerRadius: 5).fill()
      host.setFill()
      UIBezierPath(roundedRect: CGRect(x: sheet.midX - 8, y: sheet.minY + 3, width: 16, height: 2), cornerRadius: 1).fill()
      block(sheet.insetBy(dx: 6, dy: 8).offsetBy(dx: 0, dy: 3))
    }
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    setNeedsDisplay()
  }
}

/// One of the four hosting cases on the Surfaces screen: a diagram, a title and the host type in mono.
final class CaseCardView: UIControl {
  init(number: Int, kind: StackDiagramView.Kind, title: String, caption: String, action: @escaping () -> Void) {
    super.init(frame: .zero)
    backgroundColor = Palette.paper
    layer.cornerRadius = Metrics.radiusPlate
    accessibilityIdentifier = "case.\(number)"
    accessibilityLabel = title
    accessibilityTraits = .button
    isAccessibilityElement = true
    let column = vstack([
      TagLabel("case \(number)", tone: .muted, filled: false),
      StackDiagramView(kind: kind),
      makeLabel(title, font: UIFont.systemFont(ofSize: 14, weight: .semibold), color: Palette.ink),
      makeLabel(caption, font: Typography.micro, color: Palette.muted),
    ], spacing: Metrics.space2, alignment: .leading)
    column.isUserInteractionEnabled = false
    column.translatesAutoresizingMaskIntoConstraints = false
    addSubview(column)
    NSLayoutConstraint.activate([
      column.topAnchor.constraint(equalTo: topAnchor, constant: Metrics.space3),
      column.bottomAnchor.constraint(lessThanOrEqualTo: bottomAnchor, constant: -Metrics.space3),
      column.leadingAnchor.constraint(equalTo: leadingAnchor, constant: Metrics.space3),
      column.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -Metrics.space3),
    ])
    addAction(UIAction { _ in action() }, for: .touchUpInside)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }
}
