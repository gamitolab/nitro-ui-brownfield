package com.gamitolab.nuib.showcase.measure

import android.app.Activity
import android.content.Context
import android.content.pm.ApplicationInfo
import android.os.Build
import android.os.PowerManager
import com.gamitolab.nuib.showcase.instruments.RunConditions

/** Reads the conditions a result is taken under. */
object ConditionsProbe {
  fun current(
    activity: Activity,
    itemCount: Int? = null,
    cellType: String? = null,
    runLengthS: Double? = null,
    sampleSize: Int? = null,
  ): RunConditions {
    val power = activity.getSystemService(Context.POWER_SERVICE) as PowerManager
    return RunConditions(
      deviceModel = "${Build.MANUFACTURER} ${Build.MODEL}",
      osVersion = "Android ${Build.VERSION.RELEASE}",
      buildConfiguration = if (activity.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
        RunConditions.BuildConfiguration.DEBUG
      } else {
        RunConditions.BuildConfiguration.RELEASE
      },
      bundleSource = BUNDLE_SOURCE,
      refreshRateHz = refreshRateHz(activity).toDouble(),
      lowPowerMode = power.isPowerSaveMode,
      thermalState = RunConditions.thermalStateFromAndroidStatus(
        if (Build.VERSION.SDK_INT >= 29) power.currentThermalStatus else null,
      ),
      isSimulator = isEmulator,
      itemCount = itemCount,
      cellType = cellType,
      runLengthS = runLengthS,
      sampleSize = sampleSize,
    )
  }

  /**
   * The app depends on the release variant of the artifact, which loads only its embedded content (docs: "Operate").
   * The library gives the host no way to ask which variant is in the app or where the content came from,
   * so the app states it from how it is built: a dev session (`nuib dev`, `nuib link --dev`) is never measured.
   */
  val BUNDLE_SOURCE = RunConditions.BundleSource.EMBEDDED

  @Suppress("DEPRECATION")
  fun refreshRateHz(activity: Activity): Float =
    if (Build.VERSION.SDK_INT >= 30) activity.display?.refreshRate ?: 0f else activity.windowManager.defaultDisplay.refreshRate

  val isEmulator: Boolean
    get() = Build.HARDWARE in setOf("ranchu", "goldfish") ||
      Build.FINGERPRINT.startsWith("generic") ||
      Build.PRODUCT.contains("sdk")
}
