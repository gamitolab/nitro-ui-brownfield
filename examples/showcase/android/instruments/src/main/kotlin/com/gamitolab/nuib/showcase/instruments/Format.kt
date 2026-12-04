package com.gamitolab.nuib.showcase.instruments

import kotlin.math.abs
import kotlin.math.floor

/** How numbers are written on screen. The same rule is implemented on iOS; `shared/fixtures/format.json` pins both. */
object Format {
  /**
   * One decimal, ties away from zero (0.25 is "0.3", -0.25 is "-0.3"), never "-0.0". Built by hand rather than with
   * `String.format`, so the result does not depend on the locale or on how the platform rounds a binary tie.
   */
  fun oneDecimal(value: Double): String {
    val tenths = roundHalfAwayFromZero(value * 10)
    if (tenths == 0.0) return "0.0"
    val magnitude = abs(tenths).toLong()
    return (if (tenths < 0) "-" else "") + "${magnitude / 10}.${magnitude % 10}"
  }

  /**
   * A mount time with its unit: "192.7 ms" below a second, "1.67 s" from a second on (hundredths, ties away from
   * zero). The note it goes in sits on the narrowest card, so it never grows past "999.9 ms".
   */
  fun mountTime(ms: Double): String {
    if (roundHalfAwayFromZero(ms * 10) < 10_000) return "${oneDecimal(ms)} ms"
    val hundredths = roundHalfAwayFromZero(ms / 10).toLong()
    val fraction = hundredths % 100
    return "${hundredths / 100}.${if (fraction < 10) "0" else ""}$fraction s"
  }

  /** Swift's `.toNearestOrAwayFromZero`; Kotlin's `round` sends ties to the even neighbour. */
  fun roundHalfAwayFromZero(value: Double): Double =
    if (value >= 0) floor(value + 0.5) else -floor(-value + 0.5)
}
