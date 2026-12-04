package com.gamitolab.nuib.showcase.instruments

/**
 * Memory numbers. Always whole process, never per side.
 *
 * MB and KB are binary units (1 MB = 1,048,576 bytes, 1 KB = 1,024 bytes), the units of `totalPss` (reported in KB)
 * and of Xcode's memory gauge.
 */
object MemoryMath {
  const val BYTES_PER_MB = 1_048_576.0
  const val BYTES_PER_KB = 1_024.0

  fun megabytes(bytes: Double): Double = bytes / BYTES_PER_MB

  /** Footprint 1,000 ms after an event minus the footprint just before it, in MB ("delta, whole process"). */
  fun deltaMB(beforeBytes: Double, afterBytes: Double): Double = (afterBytes - beforeBytes) / BYTES_PER_MB

  /**
   * Least-squares slope of the footprint across cycles `first..last` (1-based, inclusive), in KB per cycle.
   * `footprintsBytes[0]` is the sample after cycle 1. Cycles outside the range are ignored; null with fewer than two
   * cycles inside it.
   */
  fun slopeKBPerCycle(footprintsBytes: List<Double>, first: Int = 5, last: Int = 20): Double? {
    val points = footprintsBytes.mapIndexed { index, bytes -> (index + 1).toDouble() to bytes / BYTES_PER_KB }
      .filter { (cycle, _) -> cycle >= first && cycle <= last }
    if (points.size < 2) return null
    val meanX = points.sumOf { it.first } / points.size
    val meanY = points.sumOf { it.second } / points.size
    val numerator = points.sumOf { (x, y) -> (x - meanX) * (y - meanY) }
    val denominator = points.sumOf { (x, _) -> (x - meanX) * (x - meanX) }
    return numerator / denominator
  }
}
