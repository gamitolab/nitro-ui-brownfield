import Darwin

/// The clock of the time-to-show marks: `mach_continuous_time`, in nanoseconds. It keeps
/// counting while the device sleeps, and it is read inside the frame callback for t2, never taken from
/// `CADisplayLink.timestamp`, which is on another clock.
enum MonotonicClock {
  private static let timebase: mach_timebase_info_data_t = {
    var info = mach_timebase_info_data_t()
    mach_timebase_info(&info)
    return info
  }()

  static func nowNs() -> UInt64 {
    mach_continuous_time() * UInt64(timebase.numer) / UInt64(timebase.denom)
  }
}
