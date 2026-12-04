package com.gamitolab.nuib.showcase.instruments

/**
 * Time to show a surface.
 *
 * t0: the host asks for the surface (taken just before it creates the host view). t1: the surface's state becomes
 * live. t2: the first frame callback after t1. All three on one monotonic clock in nanoseconds
 * (`SystemClock.elapsedRealtimeNanos` on Android, `mach_continuous_time` on iOS). The stages come from the library's
 * `SurfaceTimings`, mirrored here so this module does not depend on the library.
 */
object ShowTime {
  enum class Stage(val serialized: String) {
    CREATE_HERMES("createHermes"), PREPARE_BYTECODE("prepareBytecode"), EVALUATE("evaluate"), MOUNT("mount");

    companion object {
      fun fromSerialized(value: String): Stage = entries.first { it.serialized == value }
    }
  }

  /** The library's `StageOutcome`. */
  sealed interface Outcome {
    data class Ran(val durationMs: Double) : Outcome
    data object AlreadyDone : Outcome
    data class MergedInto(val stage: Stage) : Outcome
    data class Failed(val durationMs: Double) : Outcome
    data object NotReached : Outcome
  }

  data class StageTiming(val stage: Stage, val outcome: Outcome)

  /** Cold: this surface booted the runtime (a boot stage ran inside the measurement). Warm: the runtime was ready. */
  enum class Kind(val serialized: String) { COLD("cold"), WARM("warm") }

  data class StageDuration(val stage: Stage, val ms: Double)

  data class Sample(
    val kind: Kind,
    /** t0 to t2: "show to first frame after live". */
    val totalMs: Double,
    /** The stages that ran, in boot order, mount last. */
    val stages: List<StageDuration>,
    /** t1 to t2. */
    val waitForFrameMs: Double,
    /** t0 to t1 not covered by a stage: host creation, scheduling between stages. */
    val unattributedMs: Double,
  )

  /**
   * One sample from the three marks and the surface's timings; null when the mount did not run or the marks are out
   * of order. A stage merged into another (prepareBytecode on Android) has no duration of its own.
   */
  fun sample(t0Ns: Long, t1Ns: Long, t2Ns: Long, boot: List<StageTiming>, mount: StageTiming): Sample? {
    if (t0Ns > t1Ns || t1Ns > t2Ns || mount.outcome !is Outcome.Ran) return null
    val stages = (boot + mount).mapNotNull { timing ->
      (timing.outcome as? Outcome.Ran)?.let { StageDuration(timing.stage, it.durationMs) }
    }
    val booted = stages.any { it.stage != Stage.MOUNT }
    val toLiveMs = (t1Ns - t0Ns) / 1_000_000.0
    return Sample(
      kind = if (booted) Kind.COLD else Kind.WARM,
      totalMs = (t2Ns - t0Ns) / 1_000_000.0,
      stages = stages,
      waitForFrameMs = (t2Ns - t1Ns) / 1_000_000.0,
      unattributedMs = toLiveMs - stages.sumOf { it.ms },
    )
  }

  /** Median; the mean of the two middle values for an even count; null when empty. */
  fun median(values: List<Double>): Double? {
    if (values.isEmpty()) return null
    val sorted = values.sorted()
    val middle = sorted.size / 2
    return if (sorted.size % 2 == 0) (sorted[middle - 1] + sorted[middle]) / 2 else sorted[middle]
  }

  /**
   * The segments of a show-to-first-frame bar, in boot order. [OTHER] is the time to `live` that no stage
   * covers (host creation, scheduling between stages).
   */
  enum class Segment(val serialized: String) {
    CREATE_HERMES("createHermes"), PREPARE_BYTECODE("prepareBytecode"), EVALUATE("evaluate"), MOUNT("mount"),
    OTHER("other"), WAIT_FOR_FRAME("waitForFrame");

    companion object {
      fun of(stage: Stage): Segment = when (stage) {
        Stage.CREATE_HERMES -> CREATE_HERMES
        Stage.PREPARE_BYTECODE -> PREPARE_BYTECODE
        Stage.EVALUATE -> EVALUATE
        Stage.MOUNT -> MOUNT
      }
    }
  }

  /**
   * One bar of the show-to-first-frame chart: each segment is the median of that stage over the samples in which it ran (a stage no sample
   * ran, such as Android's merged prepareBytecode, is left out; negative "other" counts as 0), and the totals.
   */
  data class Breakdown(
    val segments: List<Part>,
    /** The median of the totals: the number written at the bar's end. */
    val totalMedianMs: Double?,
    val fastestMs: Double?,
    val slowestMs: Double?,
    val count: Int,
  ) {
    data class Part(val segment: Segment, val medianMs: Double, /** Samples in which the segment ran. */ val count: Int)

    /** The length of the stacked bar: the sum of the segment medians. It can differ from [totalMedianMs]. */
    val stackedMs: Double get() = segments.sumOf { it.medianMs }

    fun medianMs(segment: Segment): Double? = segments.firstOrNull { it.segment == segment }?.medianMs

    companion object {
      fun of(samples: List<Sample>): Breakdown {
        val values = mutableMapOf<Segment, MutableList<Double>>()
        for (sample in samples) {
          sample.stages.forEach { values.getOrPut(Segment.of(it.stage)) { mutableListOf() } += it.ms }
          values.getOrPut(Segment.OTHER) { mutableListOf() } += maxOf(0.0, sample.unattributedMs)
          values.getOrPut(Segment.WAIT_FOR_FRAME) { mutableListOf() } += sample.waitForFrameMs
        }
        val parts = Segment.entries.mapNotNull { segment ->
          val list = values[segment] ?: return@mapNotNull null
          median(list)?.let { Part(segment, it, list.size) }
        }
        val totals = samples.map { it.totalMs }
        return Breakdown(parts, median(totals), totals.minOrNull(), totals.maxOrNull(), samples.size)
      }
    }
  }

  /** One cold sample with the conditions it was taken under. */
  data class ColdSample(val sample: Sample, val conditions: RunConditions)

  /**
   * The cold samples kept on disk: one per launch, the last [CAPACITY], all from one build. A sample from another
   * build (the app or the bundle changed) starts the log over.
   */
  data class ColdLog(val buildKey: String, val samples: List<ColdSample> = emptyList()) {
    fun appending(sample: ColdSample, buildKey: String): ColdLog {
      val kept = if (buildKey == this.buildKey) samples else emptyList()
      return ColdLog(buildKey, (kept + sample).takeLast(CAPACITY))
    }

    companion object {
      const val CAPACITY = 10
    }
  }
}
