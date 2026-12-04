package com.gamitolab.nuib.showcase.instruments

import com.gamitolab.nuib.showcase.instruments.Fixtures.objects
import com.gamitolab.nuib.showcase.instruments.Fixtures.text
import com.gamitolab.nuib.showcase.instruments.ShowTime.Outcome
import com.gamitolab.nuib.showcase.instruments.ShowTime.Stage
import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

class ShowTimeTest {
  private fun timing(json: JSONObject): ShowTime.StageTiming {
    val outcome = when (json.getString("outcome")) {
      "ran" -> Outcome.Ran(json.getDouble("ms"))
      "alreadyDone" -> Outcome.AlreadyDone
      "mergedInto" -> Outcome.MergedInto(Stage.fromSerialized(json.getString("into")))
      "failed" -> Outcome.Failed(json.getDouble("ms"))
      else -> Outcome.NotReached
    }
    return ShowTime.StageTiming(Stage.fromSerialized(json.getString("stage")), outcome)
  }

  @Test
  fun samples() {
    for (item in Fixtures.load("surface-clock").getJSONArray("samples").objects()) {
      val name = item.getString("name")
      val sample = ShowTime.sample(
        item.getLong("t0Ns"), item.getLong("t1Ns"), item.getLong("t2Ns"),
        item.getJSONArray("boot").objects().map(::timing), timing(item.getJSONObject("mount")),
      )
      if (item.isNull("expected")) {
        assertNull(sample, name)
        continue
      }
      val expected = item.getJSONObject("expected")
      assertNotNull(sample, name)
      assertEquals(expected.getString("kind"), sample.kind.serialized, name)
      assertEquals(expected.getString("total"), Format.oneDecimal(sample.totalMs), name)
      assertEquals(expected.getString("waitForFrame"), Format.oneDecimal(sample.waitForFrameMs), name)
      assertEquals(expected.getString("unattributed"), Format.oneDecimal(sample.unattributedMs), name)
      val stages = expected.getJSONArray("stages").let { array -> (0 until array.length()).map { array.getString(it) } }
      assertEquals(stages, sample.stages.map { it.stage.serialized }, name)
    }
  }

  @Test
  fun medians() {
    for (item in Fixtures.load("surface-clock").getJSONArray("medians").objects()) {
      val values = item.getJSONArray("values").let { array -> (0 until array.length()).map { array.getDouble(it) } }
      assertEquals(item.text("text"), ShowTime.median(values)?.let(Format::oneDecimal), "$values")
    }
  }

  @Test
  fun coldLog() {
    val file = Fixtures.load("surface-clock").getJSONObject("coldLog")
    assertEquals(file.getInt("capacity"), ShowTime.ColdLog.CAPACITY)
    val conditions = RunConditions(
      "fixture", "0", RunConditions.BuildConfiguration.RELEASE, RunConditions.BundleSource.EMBEDDED, 60.0, false,
      RunConditions.ThermalState.NOMINAL, false,
    )
    fun cold(total: Double) = ShowTime.ColdSample(ShowTime.Sample(ShowTime.Kind.COLD, total, emptyList(), 0.0, 0.0), conditions)
    fun totals(json: JSONObject) = json.getJSONArray("totals").let { array -> (0 until array.length()).map { array.getDouble(it) } }

    val appends = file.getJSONArray("appends")
    var log = ShowTime.ColdLog(appends.getJSONArray(0).getString(0))
    for (index in 0 until appends.length()) {
      val append = appends.getJSONArray(index)
      log = log.appending(cold(append.getDouble(1)), append.getString(0))
    }
    assertEquals(file.getJSONObject("afterAppends").getString("buildKey"), log.buildKey)
    assertEquals(totals(file.getJSONObject("afterAppends")), log.samples.map { it.sample.totalMs })

    val then = file.getJSONArray("thenAppend")
    log = log.appending(cold(then.getDouble(1)), then.getString(0))
    assertEquals(file.getJSONObject("afterNewBuild").getString("buildKey"), log.buildKey)
    assertEquals(totals(file.getJSONObject("afterNewBuild")), log.samples.map { it.sample.totalMs })
  }
}
