# Instrument fixtures

Inputs and expected outputs for the pure measurement code, read by both test suites: `swift test` in
`ios/Instruments` and `./gradlew :instruments:test` in `android`. One set of files, so both platforms compute every
number the same way.

These fixtures are **hand-computed**, not recorded on a device: each case is small enough to check by hand, and each
one pins a measurement rule (the 1.5 × period threshold on iOS, the deadline rule on Android, rounding of ties, the period of the same sample,
the five causes of "Not representative", the least-squares slope over cycles 5 to 20, the cold and warm split).
Recordings from a device are added when the app can export a run.

| File | Pins |
| --- | --- |
| `format.json` | Numbers on screen: one decimal, ties away from zero, no negative zero. |
| `frames.json` | Frame intervals, dropped frames (iOS: interval over 1.5 × the period), share of expected frames, percentiles, frame rate over the last second. Android reads it for intervals, percentiles and frame rate only. |
| `android-frame-metrics.json` | Android dropped frames from `FrameMetrics`: late when `TOTAL_DURATION > DEADLINE`, `ceil((TOTAL_DURATION - DEADLINE) / period)` frames each, idle gaps not dropped; includes a still screen that must read 0. |
| `conditions.json` | The "Not representative" rule and the order of its reasons. |
| `memory.json` | MB conversion, deltas, the slope of the footprint across cycles 5 to 20. |
| `surface-clock.json` | Time to show a surface: total, stages, wait for the frame, cold or warm, median, the cold-sample log. |
| `chart-axis.json` | Chart axes: steps of 1, 2, 2.5 or 5 × 10^k, bounds rounded out, at most the given number of ticks. |
| `chart-series.json` | The frame interval line of one run (one point per interval, no smoothing) and which run is drawn: the middle one of a side. |
| `android-chart-gaps.json` | Android only: the same line, broken where `FrameDeadline` counts an idle gap. |
| `android-frame-rule.json` | Android only: a refresh period per frame (a rate change mid-run reads no idle gap) and lateness charged to the late frame (the interval ending at a late frame is late, never idle; its drops counted once); a still screen still reads 0; with `framesDue` (a scripted solo run) no interval is idle. |
| `stage-medians.json` | Show to first frame: the median of each stage in boot order, "other" for time to `live` no stage covers, the median total with fastest, slowest and count. |
| `cycle-deltas.json` | Memory across cycles, table column: the change after each cycle, cycle 1 against the baseline before it. |
| `stamp-selection.json` | A chart draws one set: the results whose Not representative stamp matches the latest one. |
