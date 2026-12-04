package com.gamitolab.nuib.showcase.instruments

import com.gamitolab.nuib.showcase.instruments.Fixtures.doubles
import com.gamitolab.nuib.showcase.instruments.Fixtures.objects
import com.gamitolab.nuib.showcase.instruments.Fixtures.text
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import org.json.JSONObject

class FrameDeadlineTest {
  private fun text(value: Double?): String? = value?.let(Format::oneDecimal)

  private fun assertIntervals(expected: JSONObject, summary: FrameDeadline.Summary, name: String) {
    assertEquals(expected.getInt("intervals"), summary.intervalsMs.size, name)
    assertEquals(expected.getInt("idleGaps"), summary.idleGaps, name)
    assertEquals(expected.text("p50"), text(summary.p50Ms), name)
    assertEquals(expected.text("p90"), text(summary.p90Ms), name)
    assertEquals(expected.text("p99"), text(summary.p99Ms), name)
    assertEquals(expected.text("max"), text(summary.maxMs), name)
  }

  @Test
  fun recordedCases() {
    val cases = Fixtures.load("android-frame-metrics").getJSONArray("cases").objects()
    assertTrue(cases.size >= 2)
    for (item in cases) {
      val name = item.getString("name")
      val vsync = item.getJSONArray("vsyncMs").doubles()
      val totals = item.getJSONArray("totalsMs").doubles()
      val deadlines = item.getJSONArray("deadlinesMs").doubles()
      val periods = item.getJSONArray("periodsMs").doubles()
      val expected = item.getJSONObject("expected")
      for (skip in listOf(true, false)) {
        val summary = FrameDeadline.summarize(vsync, totals, deadlines, periods, skipIdleGaps = skip)
        assertEquals(expected.getInt("frames"), summary.frames, name)
        assertEquals(expected.getInt("late"), summary.lateFrames, name)
        assertEquals(expected.getInt("dropped"), summary.droppedFrames, name)
        assertEquals(expected.text("droppedSharePercent"), text(summary.droppedShare?.times(100)), name)
        assertIntervals(expected.getJSONObject(if (skip) "skipIdleGaps" else "allIntervals"), summary, "$name (skip $skip)")
      }
    }
  }

  /** The rule of android-frame-rule.json: a period per frame, lateness charged to the late frame, idle only when nothing was due. */
  @Test
  fun perFramePeriodAndLateCharging() {
    val cases = Fixtures.load("android-frame-rule").getJSONArray("cases").objects()
    assertTrue(cases.size >= 3)
    for (item in cases) {
      val name = item.getString("name")
      val summary = FrameDeadline.summarize(
        item.getJSONArray("vsyncMs").doubles(), item.getJSONArray("totalsMs").doubles(),
        item.getJSONArray("deadlinesMs").doubles(), item.getJSONArray("periodsMs").doubles(),
        skipIdleGaps = true, intendedMs = item.getJSONArray("intendedVsyncMs").doubles(),
        framesDue = item.optBoolean("framesDue", false),
      )
      val expected = item.getJSONObject("expected")
      assertEquals(expected.getInt("frames"), summary.frames, name)
      assertEquals(expected.getInt("late"), summary.lateFrames, name)
      assertEquals(expected.getInt("dropped"), summary.droppedFrames, name)
      assertEquals(expected.getInt("idleGaps"), summary.idleGaps, name)
      assertEquals(expected.getInt("intervals"), summary.intervalsMs.size, name)
      assertEquals(expected.text("max"), text(summary.maxMs), name)
    }
  }

  @Test
  fun intervalKinds() {
    val vsync = doubleArrayOf(0.0, 16.0, 116.0, 132.0, 632.0, 680.0)
    // Frame 2 was due at 32 and is late; frame 4 was not due until 632 (idle); frame 5 was due at 648, started at 680
    // and finished inside its deadline: a frame was due, so the interval is kept, not idle, and drops nothing.
    val intended = doubleArrayOf(0.0, 16.0, 32.0, 132.0, 632.0, 648.0)
    val totals = doubleArrayOf(4.0, 4.0, 90.0, 4.0, 4.0, 10.0)
    val sixteens = DoubleArray(6) { 16.0 }
    val kinds = (1 until 6).map { FrameDeadline.classify(it, vsync, intended, totals, sixteens, sixteens) }
    assertEquals(listOf(FrameDeadline.IntervalKind.DUE, FrameDeadline.IntervalKind.LATE, FrameDeadline.IntervalKind.DUE,
      FrameDeadline.IntervalKind.IDLE, FrameDeadline.IntervalKind.DUE), kinds)
  }

  /** framesDue (a scripted solo run): nothing is idle; an interval ending at a late frame is late, any other is due. */
  @Test
  fun whenFramesAreDueNothingIsIdle() {
    val vsync = doubleArrayOf(0.0, 16.0, 116.0, 132.0, 632.0)
    // Frame 2 was rescheduled (intended 100, the main thread missed vsyncs) and is on time; frame 3 is late; frame 4
    // comes 500 ms later. Without framesDue, intervals 1 and 3 are idle by the intended-vsync rule.
    val intended = doubleArrayOf(0.0, 16.0, 100.0, 116.0, 632.0)
    val totals = doubleArrayOf(4.0, 4.0, 10.0, 40.0, 4.0)
    val sixteens = DoubleArray(5) { 16.0 }
    fun kinds(due: Boolean) = (1 until 5).map { FrameDeadline.classify(it, vsync, intended, totals, sixteens, sixteens, framesDue = due) }
    val k = FrameDeadline.IntervalKind.entries.associateBy { it.name }
    assertEquals(listOf(k["DUE"], k["IDLE"], k["LATE"], k["IDLE"]), kinds(false))
    assertEquals(listOf(k["DUE"], k["DUE"], k["LATE"], k["DUE"]), kinds(true))
    val summary = FrameDeadline.summarize(vsync, totals, sixteens, sixteens, skipIdleGaps = true, intendedMs = intended, framesDue = true)
    assertEquals(0, summary.idleGaps)
    assertEquals(4, summary.intervalsMs.size, "every interval kept, the long ones too")
    assertEquals(2, summary.droppedFrames, "dropped stays per late frame: ceil((40 - 16) / 16)")
  }

  @Test
  fun aStillScreenDropsNothing() {
    val summary = FrameDeadline.summarize(
      vsyncMs = doubleArrayOf(0.0, 1_000.0, 2_000.0),
      totalsMs = doubleArrayOf(3.0, 3.0, 3.0),
      deadlinesMs = doubleArrayOf(16.0, 16.0, 16.0),
      periodsMs = doubleArrayOf(16.0, 16.0, 16.0),
      skipIdleGaps = true,
    )
    assertEquals(0, summary.droppedFrames)
    assertEquals(0, summary.intervalsMs.size, "both gaps are idle, not slow frames")
  }

  @Test
  fun perFrameRule() {
    assertEquals(0, FrameDeadline.droppedFrames(16.0, 16.0, 16.0), "exactly the deadline is on time")
    assertEquals(1, FrameDeadline.droppedFrames(16.1, 16.0, 16.0))
    assertEquals(1, FrameDeadline.droppedFrames(32.0, 16.0, 16.0), "one period late is one frame")
    assertEquals(2, FrameDeadline.droppedFrames(32.1, 16.0, 16.0))
    assertEquals(0, FrameDeadline.droppedFrames(40.0, 16.0, 0.0), "no period, nothing judged")
    assertFalse(FrameDeadline.isIdle(24.0, 0, 16.0), "intended 1.5 periods after an on-time frame: a frame was due")
    assertTrue(FrameDeadline.isIdle(24.1, 0, 16.0))
    assertFalse(FrameDeadline.isIdle(40.0, 1, 16.0), "a late earlier frame accounts for its dropped frames")
  }

  @Test
  fun aRangeOfFramesAndPooledRuns() {
    val vsync = doubleArrayOf(0.0, 10.0, 20.0, 30.0)
    val totals = doubleArrayOf(25.0, 5.0, 15.0, 5.0)
    val tens = doubleArrayOf(10.0, 10.0, 10.0, 10.0)
    assertEquals(1, FrameDeadline.firstAfter(vsync, 5.0))
    assertEquals(4, FrameDeadline.firstAfter(vsync, 30.0))
    val tail = FrameDeadline.summarize(vsync, totals, tens, tens, skipIdleGaps = true, from = 1)
    assertEquals(3, tail.frames)
    assertEquals(1, tail.droppedFrames, "the late first frame is outside the range")
    assertEquals(2, tail.intervalsMs.size)
    val partly = FrameDeadline.summarize(vsync, totals, tens, tens, skipIdleGaps = false, count = 2)
    assertEquals(2, partly.frames)
    val pooled = FrameDeadline.pool(listOf(tail, partly))
    assertEquals(5, pooled.frames)
    assertEquals(1 + 2, pooled.droppedFrames)
    assertEquals(listOf(10.0, 10.0, 10.0), pooled.intervalsMs.toList())
  }
}
