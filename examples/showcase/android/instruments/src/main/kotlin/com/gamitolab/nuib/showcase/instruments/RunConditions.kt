package com.gamitolab.nuib.showcase.instruments

/** The conditions every result carries, and the "Not representative" rule (rule 4). */
data class RunConditions(
  val deviceModel: String,
  val osVersion: String,
  val buildConfiguration: BuildConfiguration,
  val bundleSource: BundleSource,
  val refreshRateHz: Double,
  val lowPowerMode: Boolean,
  val thermalState: ThermalState,
  /** An emulator (Android) or a simulator (iOS). */
  val isSimulator: Boolean,
  val itemCount: Int? = null,
  val cellType: String? = null,
  val runLengthS: Double? = null,
  val sampleSize: Int? = null,
) {
  enum class BuildConfiguration(val serialized: String) { DEBUG("debug"), RELEASE("release") }

  /** Where the surfaces' JavaScript comes from: the bundle embedded in the artifact, or a dev server. */
  enum class BundleSource(val serialized: String) { EMBEDDED("embedded"), DEV_SERVER("devServer") }

  /** iOS's thermal states; Android's thermal status is mapped onto them. UNKNOWN below API 29. */
  enum class ThermalState(val serialized: String) {
    NOMINAL("nominal"), FAIR("fair"), SERIOUS("serious"), CRITICAL("critical"), UNKNOWN("unknown"),
  }

  enum class NotRepresentativeReason(val serialized: String) {
    DEBUG_BUILD("debugBuild"), SIMULATOR("simulator"), DEV_SERVER("devServer"), LOW_POWER_MODE("lowPowerMode"),
    THERMAL_STATE("thermalState"),
  }

  /**
   * Why a result taken under these conditions is not representative, in a fixed order; empty when it is. A thermal
   * state above "fair" counts, and so does an unknown one: the rule needs the state to be known to be at most "fair".
   */
  val notRepresentativeReasons: List<NotRepresentativeReason>
    get() = buildList {
      if (buildConfiguration == BuildConfiguration.DEBUG) add(NotRepresentativeReason.DEBUG_BUILD)
      if (isSimulator) add(NotRepresentativeReason.SIMULATOR)
      if (bundleSource == BundleSource.DEV_SERVER) add(NotRepresentativeReason.DEV_SERVER)
      if (lowPowerMode) add(NotRepresentativeReason.LOW_POWER_MODE)
      when (thermalState) {
        ThermalState.NOMINAL, ThermalState.FAIR -> Unit
        ThermalState.SERIOUS, ThermalState.CRITICAL, ThermalState.UNKNOWN -> add(NotRepresentativeReason.THERMAL_STATE)
      }
    }

  val isRepresentative: Boolean
    get() = notRepresentativeReasons.isEmpty()

  companion object {
    /**
     * Android's `PowerManager` thermal status onto the four iOS states: NONE is nominal, LIGHT fair, MODERATE and
     * SEVERE serious, CRITICAL and above critical. Values from `PowerManager.THERMAL_STATUS_*` (0 to 6).
     */
    fun thermalStateFromAndroidStatus(status: Int?): ThermalState =
      when (status) {
        null -> ThermalState.UNKNOWN
        0 -> ThermalState.NOMINAL
        1 -> ThermalState.FAIR
        2, 3 -> ThermalState.SERIOUS
        else -> if (status >= 4) ThermalState.CRITICAL else ThermalState.UNKNOWN
      }
  }
}
