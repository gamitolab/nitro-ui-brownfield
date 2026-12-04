/// Memory numbers. Always whole process, never per side.
///
/// MB and KB are binary units (1 MB = 1,048,576 bytes, 1 KB = 1,024 bytes), the units of Xcode's memory gauge and of
/// Android's `totalPss` (reported in KB).
public enum MemoryMath {
  public static let bytesPerMB = 1_048_576.0
  public static let bytesPerKB = 1_024.0

  public static func megabytes(_ bytes: Double) -> Double { bytes / bytesPerMB }

  /// Footprint 1,000 ms after an event minus the footprint just before it, in MB ("delta, whole process").
  public static func deltaMB(beforeBytes: Double, afterBytes: Double) -> Double {
    (afterBytes - beforeBytes) / bytesPerMB
  }

  /// Least-squares slope of the footprint across cycles `first...last` (1-based, inclusive), in KB per cycle.
  /// `footprintsBytes[0]` is the sample after cycle 1. Cycles outside the range are ignored; nil with fewer than two
  /// cycles inside it.
  public static func slopeKBPerCycle(footprintsBytes: [Double], first: Int = 5, last: Int = 20) -> Double? {
    let points = footprintsBytes.enumerated()
      .map { (cycle: Double($0.offset + 1), kb: $0.element / bytesPerKB) }
      .filter { $0.cycle >= Double(first) && $0.cycle <= Double(last) }
    guard points.count >= 2 else { return nil }
    let n = Double(points.count)
    let meanX = points.reduce(0) { $0 + $1.cycle } / n
    let meanY = points.reduce(0) { $0 + $1.kb } / n
    let numerator = points.reduce(0) { $0 + ($1.cycle - meanX) * ($1.kb - meanY) }
    let denominator = points.reduce(0) { $0 + ($1.cycle - meanX) * ($1.cycle - meanX) }
    return numerator / denominator
  }
}
