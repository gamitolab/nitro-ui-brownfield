package com.gamitolab.nuib.showcase.compare

/**
 * The stress controls: one settings object drives both lists. Items and Cell reach the native list and
 * `TrailList`; Scroll speed and Run length are kept here for the solo runs. It lives for the process, so an
 * Activity re-creation (a night-mode switch) keeps it.
 */
data class CompareSettings(
  val items: Int = 1_000,
  val cell: Cell = Cell.IMAGE,
  val speed: Speed = Speed.FAST,
  val runLengthS: Int = 10,
) {
  enum class Cell(val title: String) { TEXT("Text"), IMAGE("Image") }

  enum class Speed(val title: String) { SLOW("Slow"), FAST("Fast") }

  companion object {
    val ITEMS = listOf(0, 100, 1_000, 10_000)
    val RUN_LENGTHS_S = listOf(5, 10, 20)

    var current = CompareSettings()
  }
}
