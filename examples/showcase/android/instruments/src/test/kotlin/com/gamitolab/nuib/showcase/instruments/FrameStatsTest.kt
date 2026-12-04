package com.gamitolab.nuib.showcase.instruments

import com.gamitolab.nuib.showcase.instruments.Fixtures.doubles
import com.gamitolab.nuib.showcase.instruments.Fixtures.objects
import com.gamitolab.nuib.showcase.instruments.Fixtures.text
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class FrameStatsTest {
  private fun text(value: Double?): String? = value?.let(Format::oneDecimal)

  @Test
  fun recordedCases() {
    val cases = Fixtures.load("frames").getJSONArray("cases").objects()
    assertTrue(cases.isNotEmpty())
    for (item in cases) {
      val name = item.getString("name")
      val timestamps = item.getJSONArray("timestampsMs").doubles()
      val stats = FrameStats.compute(timestamps, item.getJSONArray("periodsMs").doubles())
      val expected = item.getJSONObject("expected")
      assertEquals(expected.getInt("intervals"), stats.intervals, name)
      assertEquals(expected.getInt("dropped"), stats.droppedFrames, name)
      assertEquals(expected.getInt("expectedFrames"), stats.expectedFrames, name)
      assertEquals(expected.text("droppedSharePercent"), text(stats.droppedShare?.times(100)), name)
      assertEquals(expected.text("p50"), text(stats.p50Ms), name)
      assertEquals(expected.text("p90"), text(stats.p90Ms), name)
      assertEquals(expected.text("p99"), text(stats.p99Ms), name)
      assertEquals(expected.text("max"), text(stats.maxMs), name)
      assertEquals(expected.getInt("frameRate"), FrameStats.frameRate(timestamps, item.getDouble("nowMs")), name)
    }
  }

  @Test
  fun droppedFrameThreshold() {
    assertEquals(0, FrameStats.droppedFrames(15.0, 10.0), "exactly 1.5x is not dropped")
    assertEquals(1, FrameStats.droppedFrames(15.1, 10.0))
    assertEquals(2, FrameStats.droppedFrames(25.0, 10.0), "2.5x rounds away from zero")
    assertEquals(0, FrameStats.droppedFrames(10.0, 0.0), "no period, nothing judged")
  }

  @Test
  fun aPartlyFilledBufferUsesOnlyItsCount() {
    val timestamps = doubleArrayOf(0.0, 10.0, 40.0, 0.0, 0.0)
    val periods = doubleArrayOf(10.0, 10.0, 10.0, 0.0, 0.0)
    val stats = FrameStats.compute(timestamps, periods, count = 3)
    assertEquals(2, stats.intervals)
    assertEquals(2, stats.droppedFrames)
    assertEquals(3, FrameStats.frameRate(timestamps, nowMs = 40.0, count = 3))
  }
}
