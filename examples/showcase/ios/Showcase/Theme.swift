import UIKit

/// The Nuib colour tokens as native colours, light and dark. Source: the documentation site's theme
/// (website/src/styles/theme.css); the React surfaces carry the same values in src/theme/tokens.ts.
/// Colour says who owns a thing: host (blue) is native, react (amber) is a React surface, lib (green) is the library,
/// rt (purple) is the runtime, risk (red) is only failure and "Not representative".
enum Palette {
  static let ink = color(0x161A22, 0xE9EDF5)
  static let paper = color(0xFFFFFF, 0x1A1F29)
  static let page = color(0xF6F7F9, 0x12161D)
  static let muted = color(0x5A6375, 0xA3ACBD)
  static let line = color(0x8A93A6, 0x6B7487)
  static let on = color(0xFFFFFF, 0x10141B)
  static let hairline = color(0xDFE3EA, 0x2C3340)
  static let hairlineSoft = color(0xE8EBF1, 0x3A4252)
  static let host = color(0x2563C9, 0x7AA7F2)
  static let hostFill = color(0xE6EEFB, 0x17253F)
  static let hostDeep = color(0x1B4A96, 0xA9C6F7)
  static let lib = color(0x0D8A6F, 0x3FC6A3)
  static let libFill = color(0xDFF4EE, 0x0F2F28)
  static let libDeep = color(0x0A6B56, 0x7FDCC3)
  static let rt = color(0x7A4FD0, 0xA98AF0)
  static let rtFill = color(0xEEE7FB, 0x261D40)
  static let rtDeep = color(0x5C3AA3, 0xC8B5F6)
  static let react = color(0xB06A00, 0xE2A23E)
  static let reactFill = color(0xFBEFD9, 0x33250E)
  static let reactDeep = color(0x8A5300, 0xF0C27A)
  static let risk = color(0xC23B32, 0xF07A70)
  static let riskFill = color(0xFBE6E4, 0x3B1A17)
  static let riskDeep = color(0x962B24, 0xF5A9A2)
  /// The boot stages of show to first frame, one purple ramp, light to dark in boot order (the design's --stage-1 to
  /// --stage-5): createHermes, prepareBytecode, evaluate, mount, wait for frame.
  static let stage1 = color(0xD9CBF7, 0x3A2B66)
  static let stage2 = color(0xB59BEF, 0x5A3FA3)
  static let stage3 = color(0x8F6AE0, 0x7D5FD6)
  static let stage4 = color(0x6A45BF, 0xA98AF0)
  static let stage5 = color(0x47298C, 0xD3C4F8)

  private static func color(_ light: UInt32, _ dark: UInt32) -> UIColor {
    UIColor { traits in rgb(traits.userInterfaceStyle == .dark ? dark : light) }
  }

  private static func rgb(_ value: UInt32) -> UIColor {
    UIColor(
      red: CGFloat((value >> 16) & 0xFF) / 255,
      green: CGFloat((value >> 8) & 0xFF) / 255,
      blue: CGFloat(value & 0xFF) / 255,
      alpha: 1)
  }
}

/// The Nuib type scale. Display and text use the system face, numbers the system monospaced face: the brand faces
/// (Space Grotesk, JetBrains Mono) are not bundled yet. Sizes follow Dynamic Type from these bases.
enum Typography {
  static let titleLarge = display(34, .bold, .largeTitle)
  static let title = display(22, .semibold, .title2)
  static let heading = display(17, .semibold, .headline)
  static let body = text(16, .regular, .body)
  static let callout = text(15, .regular, .callout)
  static let caption = text(13, .regular, .footnote)
  static let micro = mono(11, .medium, .caption2)
  static let numberHero = mono(48, .medium, .largeTitle)
  static let number = mono(22, .medium, .title2)
  static let numberSmall = mono(15, .regular, .callout)

  private static func display(_ size: CGFloat, _ weight: UIFont.Weight, _ style: UIFont.TextStyle) -> UIFont {
    UIFontMetrics(forTextStyle: style).scaledFont(for: .systemFont(ofSize: size, weight: weight))
  }

  private static func text(_ size: CGFloat, _ weight: UIFont.Weight, _ style: UIFont.TextStyle) -> UIFont {
    UIFontMetrics(forTextStyle: style).scaledFont(for: .systemFont(ofSize: size, weight: weight))
  }

  private static func mono(_ size: CGFloat, _ weight: UIFont.Weight, _ style: UIFont.TextStyle) -> UIFont {
    UIFontMetrics(forTextStyle: style).scaledFont(for: .monospacedSystemFont(ofSize: size, weight: weight))
  }
}

/// Spacing and radius tokens.
enum Metrics {
  static let space2: CGFloat = 8
  static let space3: CGFloat = 12
  static let space4: CGFloat = 16
  static let space6: CGFloat = 24
  static let radiusControl: CGFloat = 10
  static let radiusPlate: CGFloat = 14
  static let radiusThumb: CGFloat = 8
  static let borderPlate: CGFloat = 1.5
}
