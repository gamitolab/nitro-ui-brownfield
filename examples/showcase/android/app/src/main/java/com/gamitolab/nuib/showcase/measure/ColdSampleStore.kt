package com.gamitolab.nuib.showcase.measure

import android.content.Context
import android.content.pm.PackageInfo
import android.os.Build
import com.gamitolab.nuib.showcase.instruments.RunConditions
import com.gamitolab.nuib.showcase.instruments.ShowTime
import org.json.JSONArray
import org.json.JSONObject

/**
 * Keeps the last 10 cold samples on disk, with their conditions. The log starts over when the
 * build changes: the key is the app's version and the time the package was last installed, and the artifact with the
 * embedded bundle is inside the package.
 */
object ColdSampleStore {
  private const val PREFERENCES = "showcase.measure"
  private const val KEY = "coldSamples"

  fun load(context: Context): ShowTime.ColdLog {
    val key = buildKey(context)
    val stored = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).getString(KEY, null)
      ?: return ShowTime.ColdLog(key)
    val log = runCatching { decode(JSONObject(stored)) }.getOrNull()
    return if (log != null && log.buildKey == key) log else ShowTime.ColdLog(key)
  }

  fun append(context: Context, sample: ShowTime.ColdSample): ShowTime.ColdLog {
    val log = load(context).appending(sample, buildKey(context))
    context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit().putString(KEY, encode(log).toString()).apply()
    return log
  }

  fun buildKey(context: Context): String {
    val info: PackageInfo = context.packageManager.getPackageInfo(context.packageName, 0)
    val code = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
    return "${info.versionName}-$code-${info.lastUpdateTime}"
  }

  private fun encode(log: ShowTime.ColdLog) = JSONObject()
    .put("buildKey", log.buildKey)
    .put("samples", JSONArray(log.samples.map { cold ->
      val sample = cold.sample
      val conditions = cold.conditions
      JSONObject()
        .put("sample", JSONObject()
          .put("kind", sample.kind.serialized)
          .put("totalMs", sample.totalMs)
          .put("waitForFrameMs", sample.waitForFrameMs)
          .put("unattributedMs", sample.unattributedMs)
          .put("stages", JSONArray(sample.stages.map { JSONObject().put("stage", it.stage.serialized).put("ms", it.ms) })))
        .put("conditions", JSONObject()
          .put("deviceModel", conditions.deviceModel)
          .put("osVersion", conditions.osVersion)
          .put("buildConfiguration", conditions.buildConfiguration.serialized)
          .put("bundleSource", conditions.bundleSource.serialized)
          .put("refreshRateHz", conditions.refreshRateHz)
          .put("lowPowerMode", conditions.lowPowerMode)
          .put("thermalState", conditions.thermalState.serialized)
          .put("isSimulator", conditions.isSimulator))
    }))

  private fun decode(json: JSONObject): ShowTime.ColdLog {
    val samples = json.getJSONArray("samples")
    return ShowTime.ColdLog(
      json.getString("buildKey"),
      (0 until samples.length()).map { index ->
        val item = samples.getJSONObject(index)
        val sample = item.getJSONObject("sample")
        val stages = sample.getJSONArray("stages")
        val conditions = item.getJSONObject("conditions")
        ShowTime.ColdSample(
          ShowTime.Sample(
            kind = ShowTime.Kind.entries.first { it.serialized == sample.getString("kind") },
            totalMs = sample.getDouble("totalMs"),
            stages = (0 until stages.length()).map {
              val stage = stages.getJSONObject(it)
              ShowTime.StageDuration(ShowTime.Stage.fromSerialized(stage.getString("stage")), stage.getDouble("ms"))
            },
            waitForFrameMs = sample.getDouble("waitForFrameMs"),
            unattributedMs = sample.getDouble("unattributedMs"),
          ),
          RunConditions(
            deviceModel = conditions.getString("deviceModel"),
            osVersion = conditions.getString("osVersion"),
            buildConfiguration = RunConditions.BuildConfiguration.entries
              .first { it.serialized == conditions.getString("buildConfiguration") },
            bundleSource = RunConditions.BundleSource.entries.first { it.serialized == conditions.getString("bundleSource") },
            refreshRateHz = conditions.getDouble("refreshRateHz"),
            lowPowerMode = conditions.getBoolean("lowPowerMode"),
            thermalState = RunConditions.ThermalState.entries.first { it.serialized == conditions.getString("thermalState") },
            isSimulator = conditions.getBoolean("isSimulator"),
          ),
        )
      },
    )
  }
}
