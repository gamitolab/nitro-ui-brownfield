package com.gamitolab.nuib.showcase.instruments

import com.gamitolab.nuib.showcase.instruments.Fixtures.doubles
import com.gamitolab.nuib.showcase.instruments.Fixtures.objects
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.json.JSONArray

/** The chart maths against the fixtures both platforms read, plus Android's gap rule for the frame interval line. */
class ChartMathTest {
  private fun close(expected: Double, actual: Double, name: String) =
    assertTrue(abs(expected - actual) < 1e-6, "$name: expected $expected, got $actual")

  private fun JSONArray.list(): List<Double> = (0 until length()).map { getDouble(it) }

  @Test
  fun niceAxes() {
    for (item in Fixtures.load("chart-axis").getJSONArray("axes").objects()) {
      val name = item.getString("name")
      val axis = ChartAxis.nice(item.getDouble("lower"), item.getDouble("upper"), item.getInt("maxTicks"))
      val expected = item.getJSONObject("expected")
      close(expected.getDouble("lower"), axis.lower, "$name lower")
      close(expected.getDouble("upper"), axis.upper, "$name upper")
      close(expected.getDouble("step"), axis.step, "$name step")
      val ticks = expected.getJSONArray("ticks").list()
      assertEquals(ticks.size, axis.ticks.size, "$name ticks")
      ticks.zip(axis.ticks).forEach { (want, got) -> close(want, got, "$name tick") }
    }
  }

  @Test
  fun seriesPoints() {
    val file = Fixtures.load("chart-series")
    for (item in file.getJSONArray("series").objects()) {
      val name = item.getString("name")
      val points = FrameSeries.points(item.getJSONArray("timestampsMs").doubles())
      val expected = item.getJSONArray("expected")
      assertEquals(expected.length(), points.size, name)
      points.forEachIndexed { index, point ->
        val pair = expected.getJSONArray(index)
        close(pair.getDouble(0), point.timeS, "$name time")
        assertEquals(Format.oneDecimal(pair.getDouble(1)), Format.oneDecimal(point.intervalMs), name)
      }
    }
    for (item in file.getJSONArray("middleRun").objects()) {
      val expected = if (item.isNull("index")) null else item.getInt("index")
      assertEquals(expected, FrameSeries.middleRunIndex(item.getInt("count")), "count ${item.getInt("count")}")
    }
  }

  @Test
  fun androidGapsBreakTheLine() {
    for (item in Fixtures.load("android-chart-gaps").getJSONArray("cases").objects()) {
      val name = item.getString("name")
      val line = FrameSeries.segments(
        item.getJSONArray("vsyncMs").doubles(), item.getJSONArray("totalsMs").doubles(),
        item.getJSONArray("deadlinesMs").doubles(), item.getJSONArray("periodsMs").doubles(),
      )
      val expected = item.getJSONObject("expected")
      assertEquals(expected.getInt("gaps"), line.gaps, name)
      val segments = expected.getJSONArray("segments")
      assertEquals(segments.length(), line.segments.size, "$name segments")
      line.segments.forEachIndexed { index, segment ->
        val want = segments.getJSONArray(index)
        assertEquals(want.length(), segment.size, "$name segment $index")
        segment.forEachIndexed { at, point ->
          close(want.getJSONArray(at).getDouble(0), point.timeS, "$name time")
          close(want.getJSONArray(at).getDouble(1), point.intervalMs, "$name interval")
        }
      }
    }
  }

  /** The chart line uses the same per-frame rule as the summary: it breaks only where the summary counts an idle gap. */
  @Test
  fun theLineBreaksWhereTheSummaryCountsIdle() {
    for (item in Fixtures.load("android-frame-rule").getJSONArray("cases").objects()) {
      val name = item.getString("name")
      val vsync = item.getJSONArray("vsyncMs").doubles()
      val intended = item.getJSONArray("intendedVsyncMs").doubles()
      val totals = item.getJSONArray("totalsMs").doubles()
      val deadlines = item.getJSONArray("deadlinesMs").doubles()
      val periods = item.getJSONArray("periodsMs").doubles()
      val due = item.optBoolean("framesDue", false)
      val line = FrameSeries.segments(vsync, totals, deadlines, periods, intendedMs = intended, framesDue = due)
      val summary = FrameDeadline.summarize(vsync, totals, deadlines, periods, skipIdleGaps = true, intendedMs = intended, framesDue = due)
      assertEquals(item.getJSONObject("expected").getInt("chartGaps"), line.gaps, name)
      assertEquals(summary.idleGaps, line.gaps, "$name: chart and summary agree")
      assertEquals(summary.intervalsMs.toList(), line.points.map { it.intervalMs }.sorted(), "$name: same intervals")
    }
  }

  @Test
  fun stageMedians() {
    for (item in Fixtures.load("stage-medians").getJSONArray("cases").objects()) {
      val name = item.getString("name")
      val samples = item.getJSONArray("samples").objects().map { sample ->
        val stages = sample.getJSONObject("stages")
        ShowTime.Sample(
          kind = ShowTime.Kind.COLD,
          totalMs = sample.getDouble("total"),
          stages = ShowTime.Stage.entries.filter { stages.has(it.serialized) }.map { ShowTime.StageDuration(it, stages.getDouble(it.serialized)) },
          waitForFrameMs = sample.getDouble("waitForFrame"),
          unattributedMs = sample.getDouble("unattributed"),
        )
      }
      val breakdown = ShowTime.Breakdown.of(samples)
      val expected = item.getJSONObject("expected")
      val segments = expected.getJSONArray("segments")
      assertEquals((0 until segments.length()).map { segments.getJSONArray(it).getString(0) }, breakdown.segments.map { it.segment.serialized }, name)
      breakdown.segments.forEachIndexed { index, part -> close(segments.getJSONArray(index).getDouble(1), part.medianMs, "$name ${part.segment}") }
      fun optional(key: String): Double? = if (expected.isNull(key)) null else expected.getDouble(key)
      assertEquals(optional("totalMedian"), breakdown.totalMedianMs, "$name total")
      assertEquals(optional("fastest"), breakdown.fastestMs, "$name fastest")
      assertEquals(optional("slowest"), breakdown.slowestMs, "$name slowest")
      assertEquals(expected.getInt("count"), breakdown.count, name)
    }
  }

  @Test
  fun cycleDeltas() {
    for (item in Fixtures.load("cycle-deltas").getJSONArray("cases").objects()) {
      val deltas = MemoryMath.cycleDeltasMB(item.getDouble("baselineBytes"), item.getJSONArray("footprintsBytes").list())
      val expected = item.getJSONArray("deltas")
      assertEquals((0 until expected.length()).map { expected.getString(it) }, deltas.map(Format::oneDecimal), item.getString("name"))
    }
  }

  @Test
  fun oneStampPerChart() {
    fun conditions(representative: Boolean) = RunConditions(
      "fixture", "0", if (representative) RunConditions.BuildConfiguration.RELEASE else RunConditions.BuildConfiguration.DEBUG,
      RunConditions.BundleSource.EMBEDDED, 60.0, false, RunConditions.ThermalState.NOMINAL, false,
    )
    for (item in Fixtures.load("stamp-selection").getJSONArray("cases").objects()) {
      val flags = item.getJSONArray("representative").let { array -> (0 until array.length()).map { array.getBoolean(it) } }
      val items = flags.mapIndexed { index, flag -> index to conditions(flag) }
      val kept = RunConditions.sameStampAsLast(items) { it.second }.map { it.first }
      val expected = item.getJSONArray("kept").let { array -> (0 until array.length()).map { array.getInt(it) } }
      assertEquals(expected, kept, item.getString("name"))
    }
  }
}
