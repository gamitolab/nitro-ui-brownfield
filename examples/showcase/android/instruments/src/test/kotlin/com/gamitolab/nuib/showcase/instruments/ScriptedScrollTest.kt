package com.gamitolab.nuib.showcase.instruments

import kotlin.test.Test
import kotlin.test.assertEquals

class ScriptedScrollTest {
  private fun assertNear(expected: Double, actual: Double, message: String? = null) = assertEquals(expected, actual, 1e-9, message)

  @Test
  fun goesDownAtConstantVelocityThenComesBack() {
    // 800 per second over a range of 1,000: bottom at 1.25 s, back at the top at 2.5 s.
    assertNear(0.0, ScriptedScroll.offset(0.0, 800.0, 1_000.0))
    assertNear(400.0, ScriptedScroll.offset(500.0, 800.0, 1_000.0))
    assertNear(1_000.0, ScriptedScroll.offset(1_250.0, 800.0, 1_000.0), "reaches the bottom")
    assertNear(600.0, ScriptedScroll.offset(1_750.0, 800.0, 1_000.0), "on the way back up")
    assertNear(0.0, ScriptedScroll.offset(2_500.0, 800.0, 1_000.0), "back at the top")
    assertNear(400.0, ScriptedScroll.offset(3_000.0, 800.0, 1_000.0), "and down again")
  }

  @Test
  fun fastIsThreeTimesSlow() {
    assertNear(3 * ScriptedScroll.offset(100.0, ScriptedScroll.SLOW_PER_S, 1e6), ScriptedScroll.offset(100.0, ScriptedScroll.FAST_PER_S, 1e6))
  }

  @Test
  fun nothingToScrollStaysAtTheTop() {
    assertNear(0.0, ScriptedScroll.offset(5_000.0, 2_400.0, 0.0), "Items 0")
    assertNear(0.0, ScriptedScroll.offset(5_000.0, 2_400.0, -50.0), "content that fits")
    assertNear(0.0, ScriptedScroll.offset(-10.0, 2_400.0, 500.0), "before the start")
  }
}
