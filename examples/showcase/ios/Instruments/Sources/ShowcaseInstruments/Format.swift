/// How numbers are written on screen. The same rule is implemented on Android, and `shared/fixtures/format.json`
/// pins both.
public enum Format {
  /// One decimal, ties away from zero (0.25 is "0.3", -0.25 is "-0.3"), never "-0.0". Built by hand rather than with
  /// a format string, so the result does not depend on the locale or on how a platform rounds a binary tie.
  public static func oneDecimal(_ value: Double) -> String {
    let tenths = (value * 10).rounded(.toNearestOrAwayFromZero)
    if tenths == 0 { return "0.0" }
    let magnitude = Int64(abs(tenths))
    return (tenths < 0 ? "-" : "") + "\(magnitude / 10).\(magnitude % 10)"
  }

  /// A mount time with its unit: "192.7 ms" below a second, "1.67 s" from a second on (hundredths, ties away from
  /// zero). The note it goes in sits on the narrowest card, so it never grows past "999.9 ms".
  public static func mountTime(_ ms: Double) -> String {
    let tenths = (ms * 10).rounded(.toNearestOrAwayFromZero)
    if tenths < 10_000 { return "\(oneDecimal(ms)) ms" }
    let hundredths = Int64((ms / 10).rounded(.toNearestOrAwayFromZero))
    let fraction = hundredths % 100
    return "\(hundredths / 100).\(fraction < 10 ? "0" : "")\(fraction) s"
  }
}
