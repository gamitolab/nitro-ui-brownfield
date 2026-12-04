import QuartzCore
import ShowcaseInstruments
import UIKit

/// Frame intervals of the main thread: a `CADisplayLink` on the main run loop in `.common`
/// mode, asking for the display's maximum rate (`CADisableMinimumFrameDurationOnPhone` is set in Info.plist so
/// ProMotion reaches 120 Hz).
///
/// Each callback writes its timestamp and refresh period (`targetTimestamp - timestamp`) into preallocated buffers;
/// nothing is formatted or logged while it records. The buffers are a ring: a run shorter than `capacity` frames keeps
/// every frame.
///
/// Limit, shown with the numbers: this is the cadence of the main thread, not of frames reaching the glass.
@MainActor
final class FrameRecorder: NSObject {
  let capacity: Int
  private var timestampsMs: [Double]
  private var periodsMs: [Double]
  private var next = 0
  private(set) var count = 0
  private var link: CADisplayLink?

  /// 14,400 frames: two minutes at 120 Hz.
  init(capacity: Int = 14_400) {
    self.capacity = capacity
    timestampsMs = Array(repeating: 0, count: capacity)
    periodsMs = Array(repeating: 0, count: capacity)
  }

  var isRunning: Bool { link != nil }

  func start() {
    guard link == nil else { return }
    let link = CADisplayLink(target: self, selector: #selector(tick(_:)))
    let maximum = Float(UIScreen.main.maximumFramesPerSecond)
    link.preferredFrameRateRange = CAFrameRateRange(minimum: min(30, maximum), maximum: maximum, preferred: maximum)
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  /// Stops and releases the display link (it retains its target).
  func stop() {
    link?.invalidate()
    link = nil
  }

  func reset() {
    next = 0
    count = 0
  }

  @objc private func tick(_ link: CADisplayLink) {
    timestampsMs[next] = link.timestamp * 1000
    periodsMs[next] = (link.targetTimestamp - link.timestamp) * 1000
    next = (next + 1) % capacity
    count = min(count + 1, capacity)
  }

  /// The recorded frames, oldest first.
  func snapshot() -> (timestampsMs: [Double], periodsMs: [Double]) {
    let start = count < capacity ? 0 : next
    let order = (0..<count).map { (start + $0) % capacity }
    return (order.map { timestampsMs[$0] }, order.map { periodsMs[$0] })
  }

  func stats() -> FrameStats {
    let recorded = snapshot()
    return FrameStats.compute(timestampsMs: recorded.timestampsMs, periodsMs: recorded.periodsMs)
  }

  /// Callbacks in the last 1,000 ms. `CADisplayLink.timestamp` is on the `CACurrentMediaTime` clock.
  func frameRate() -> Int {
    FrameStats.frameRate(timestampsMs: snapshot().timestampsMs, nowMs: CACurrentMediaTime() * 1000)
  }
}
