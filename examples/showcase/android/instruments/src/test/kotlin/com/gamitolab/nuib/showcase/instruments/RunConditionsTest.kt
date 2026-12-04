package com.gamitolab.nuib.showcase.instruments

import com.gamitolab.nuib.showcase.instruments.Fixtures.objects
import com.gamitolab.nuib.showcase.instruments.RunConditions.BuildConfiguration
import com.gamitolab.nuib.showcase.instruments.RunConditions.BundleSource
import com.gamitolab.nuib.showcase.instruments.RunConditions.ThermalState
import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals

class RunConditionsTest {
  private fun field(change: JSONObject, base: JSONObject, key: String): Any = if (change.has(key)) change.get(key) else base.get(key)

  private fun conditions(base: JSONObject, change: JSONObject) = RunConditions(
    deviceModel = "fixture",
    osVersion = "0",
    buildConfiguration = BuildConfiguration.entries.first { it.serialized == field(change, base, "buildConfiguration") },
    bundleSource = BundleSource.entries.first { it.serialized == field(change, base, "bundleSource") },
    refreshRateHz = 120.0,
    lowPowerMode = field(change, base, "lowPowerMode") as Boolean,
    thermalState = ThermalState.entries.first { it.serialized == field(change, base, "thermalState") },
    isSimulator = field(change, base, "isSimulator") as Boolean,
  )

  @Test
  fun notRepresentativeRule() {
    val file = Fixtures.load("conditions")
    val base = file.getJSONObject("base")
    for (item in file.getJSONArray("cases").objects()) {
      val name = item.getString("name")
      val result = conditions(base, item.getJSONObject("change"))
      val reasons = item.getJSONArray("reasons").let { array -> (0 until array.length()).map { array.getString(it) } }
      assertEquals(reasons, result.notRepresentativeReasons.map { it.serialized }, name)
      assertEquals(reasons.isEmpty(), result.isRepresentative, name)
    }
  }

  @Test
  fun androidThermalStatusMapsOntoTheFourStates() {
    val expected = mapOf(
      null to ThermalState.UNKNOWN, 0 to ThermalState.NOMINAL, 1 to ThermalState.FAIR, 2 to ThermalState.SERIOUS,
      3 to ThermalState.SERIOUS, 4 to ThermalState.CRITICAL, 5 to ThermalState.CRITICAL, 6 to ThermalState.CRITICAL,
      -1 to ThermalState.UNKNOWN,
    )
    for ((status, state) in expected) assertEquals(state, RunConditions.thermalStateFromAndroidStatus(status), "status $status")
  }
}
