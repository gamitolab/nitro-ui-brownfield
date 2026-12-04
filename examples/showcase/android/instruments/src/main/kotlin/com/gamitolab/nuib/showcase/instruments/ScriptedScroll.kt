package com.gamitolab.nuib.showcase.instruments

/**
 * The scripted scroll of a solo run: constant velocity from the top to the bottom and back,
 * reversing at each end, as a function of the time since the scroll started. The app sets the list's offset to this
 * value once per display frame, from one clock.
 */
object ScriptedScroll {
  /** Slow and Fast of the stress controls, in dp (Android) or pt (iOS) per second. */
  const val SLOW_PER_S = 800.0
  const val FAST_PER_S = 2_400.0

  /**
   * The offset at `elapsedMs` for a list whose offset runs from 0 to `range` (content height minus viewport height),
   * moving at `velocityPerS` in the same unit as `range`. A range of 0 or less (Items 0, content that fits) stays at 0.
   */
  fun offset(elapsedMs: Double, velocityPerS: Double, range: Double): Double {
    if (range <= 0 || velocityPerS <= 0 || elapsedMs <= 0) return 0.0
    val travelled = velocityPerS * elapsedMs / 1_000
    val leg = travelled % (2 * range)
    return if (leg <= range) leg else 2 * range - leg
  }
}
